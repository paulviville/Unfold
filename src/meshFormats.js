import { parseOff } from './meshModel.js';

/**
 * Mesh file readers. Every reader returns {vertices: [x,y,z][], faces: int[][], comments: string[]}
 * (comments are only used by OFF project files).
 */
export const MESH_EXTENSIONS = ['.off', '.obj', '.ply', '.stl'];

export function parseMeshFile(name, buffer) {
	const ext = name.toLowerCase().match(/\.[^.]*$/)?.[0];
	let geometry;
	switch (ext) {
		case '.off': geometry = parseOff(decode(buffer)); break;
		case '.obj': geometry = parseObj(decode(buffer)); break;
		case '.ply': geometry = parsePly(buffer); break;
		case '.stl': geometry = parseStl(buffer); break;
		default: throw new Error(`unsupported format "${ext ?? name}" (supported: ${MESH_EXTENSIONS.join(', ')})`);
	}
	return cleanGeometry(geometry);
}

const decode = buffer => (typeof buffer === 'string' ? buffer : new TextDecoder().decode(buffer));

/// removes repeated consecutive vertices and degenerate faces
export function cleanGeometry({ vertices, faces, comments = [] }) {
	const cleaned = [];
	for (const face of faces) {
		const f = face.filter((v, i) => v !== face[(i + 1) % face.length]);
		if (new Set(f).size >= 3) cleaned.push(f);
	}
	if (!cleaned.length) throw new Error('no faces found');
	if (cleaned.some(f => f.some(v => v < 0 || v >= vertices.length)))
		throw new Error('face refers to a missing vertex');
	return { vertices, faces: cleaned, comments };
}

// ---------- OBJ ----------

export function parseObj(str) {
	const vertices = [], faces = [];
	for (const raw of str.split(/\r?\n/)) {
		const parts = raw.trim().split(/\s+/);
		if (parts[0] === 'v') {
			vertices.push(parts.slice(1, 4).map(parseFloat));
		} else if (parts[0] === 'f') {
			// "f 1 2 3", "f 1/1 2/2 3/3", "f 1//1 ...", negative = relative indices
			faces.push(parts.slice(1).map(p => {
				const i = parseInt(p.split('/')[0]);
				return i < 0 ? vertices.length + i : i - 1;
			}));
		}
	}
	return { vertices, faces };
}

// ---------- PLY ----------

const PLY_TYPES = {
	char: ['Int8', 1], int8: ['Int8', 1], uchar: ['Uint8', 1], uint8: ['Uint8', 1],
	short: ['Int16', 2], int16: ['Int16', 2], ushort: ['Uint16', 2], uint16: ['Uint16', 2],
	int: ['Int32', 4], int32: ['Int32', 4], uint: ['Uint32', 4], uint32: ['Uint32', 4],
	float: ['Float32', 4], float32: ['Float32', 4], double: ['Float64', 8], float64: ['Float64', 8],
};

export function parsePly(buffer) {
	const bytes = new Uint8Array(buffer);
	// header is ASCII, ends with "end_header\n"
	const headerText = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 65536)));
	const end = headerText.indexOf('end_header');
	if (!headerText.startsWith('ply') || end < 0) throw new Error('invalid PLY header');
	const headerEnd = headerText.indexOf('\n', end) + 1;

	let format;
	const elements = [];
	for (const line of headerText.slice(0, end).split(/\r?\n/)) {
		const p = line.trim().split(/\s+/);
		if (p[0] === 'format') format = p[1];
		else if (p[0] === 'element') elements.push({ name: p[1], count: parseInt(p[2]), properties: [] });
		else if (p[0] === 'property') {
			const props = elements.at(-1).properties;
			if (p[1] === 'list') props.push({ name: p[4], list: true, countType: p[2], type: p[3] });
			else props.push({ name: p[2], type: p[1] });
		}
	}

	// value reader for ascii or binary data
	let next;
	if (format === 'ascii') {
		const tokens = new TextDecoder().decode(bytes.subarray(headerEnd)).trim().split(/\s+/);
		let i = 0;
		next = () => parseFloat(tokens[i++]);
	} else if (format === 'binary_little_endian' || format === 'binary_big_endian') {
		const view = new DataView(buffer instanceof ArrayBuffer ? buffer : bytes.buffer, bytes.byteOffset);
		const little = format === 'binary_little_endian';
		let offset = headerEnd;
		next = type => {
			const [getter, size] = PLY_TYPES[type] ?? (() => { throw new Error(`unknown PLY type ${type}`); })();
			const v = view['get' + getter](offset, little);
			offset += size;
			return v;
		};
	} else {
		throw new Error(`unsupported PLY format ${format}`);
	}

	const vertices = [], faces = [];
	for (const el of elements) {
		for (let k = 0; k < el.count; ++k) {
			const record = {};
			for (const prop of el.properties) {
				if (prop.list) {
					const n = next(prop.countType);
					const list = [];
					for (let j = 0; j < n; ++j) list.push(next(prop.type));
					record[prop.name] = list;
				} else {
					record[prop.name] = next(prop.type);
				}
			}
			if (el.name === 'vertex') vertices.push([record.x, record.y, record.z]);
			else if (el.name === 'face') faces.push((record.vertex_indices ?? record.vertex_index).map(Math.round));
		}
	}
	return { vertices, faces };
}

// ---------- STL ----------

/// STL is a triangle soup: identical corner positions are merged into vertices
export function parseStl(buffer) {
	const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new TextEncoder().encode(buffer);
	const triangles = [];
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const isBinary = bytes.length >= 84 && 84 + 50 * view.getUint32(80, true) === bytes.length;

	if (isBinary) {
		const n = view.getUint32(80, true);
		for (let t = 0; t < n; ++t) {
			const base = 84 + 50 * t + 12; // skip normal
			const tri = [];
			for (let c = 0; c < 3; ++c)
				tri.push([0, 1, 2].map(a => view.getFloat32(base + 12 * c + 4 * a, true)));
			triangles.push(tri);
		}
	} else {
		const text = new TextDecoder().decode(bytes);
		const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
		let m, tri = [];
		while ((m = re.exec(text))) {
			tri.push([parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])]);
			if (tri.length === 3) { triangles.push(tri); tri = []; }
		}
	}

	const vertices = [], index = new Map();
	const vertexId = p => {
		const key = p.map(x => x.toPrecision(7)).join(',');
		if (!index.has(key)) { index.set(key, vertices.length); vertices.push(p); }
		return index.get(key);
	};
	const faces = triangles.map(tri => tri.map(vertexId));
	return { vertices, faces };
}
