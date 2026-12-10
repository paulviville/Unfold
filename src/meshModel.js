import * as THREE from '../CMapJS/Libs/three.module.js';
import { CMap2 } from '../CMapJS/CMap/CMap.js';

/**
 * Parses an OFF string.
 * Comment lines (starting with '#') are returned separately so that the
 * project file format can store its extra data in them.
 * @returns {{vertices: number[][], faces: number[][], comments: string[]}}
 */
export function parseOff(str) {
	const comments = [];
	const tokens = [];
	for (const rawLine of str.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line.startsWith('#')) {
			comments.push(line);
			continue;
		}
		const content = line.split('#')[0].trim();
		if (content.length)
			tokens.push(...content.split(/\s+/));
	}

	let i = 0;
	if (/^[A-Z]*OFF$/i.test(tokens[0]))
		++i;
	const nbVertices = parseInt(tokens[i++]);
	const nbFaces = parseInt(tokens[i++]);
	i++; // nb edges, unused
	if (!Number.isFinite(nbVertices) || !Number.isFinite(nbFaces))
		throw new Error('Invalid OFF header');

	const vertices = [];
	for (let v = 0; v < nbVertices; ++v) {
		vertices.push([parseFloat(tokens[i++]), parseFloat(tokens[i++]), parseFloat(tokens[i++])]);
	}

	const faces = [];
	for (let f = 0; f < nbFaces; ++f) {
		const degree = parseInt(tokens[i++]);
		const face = [];
		for (let k = 0; k < degree; ++k)
			face.push(parseInt(tokens[i++]));
		faces.push(face);
	}

	if (vertices.some(v => v.some(x => !Number.isFinite(x))) || faces.some(f => f.some(x => !Number.isInteger(x))))
		throw new Error('Invalid OFF data');

	return { vertices, faces, comments };
}

export function writeOff(vertices, faces) {
	let str = 'OFF\n';
	str += `${vertices.length} ${faces.length} 0\n`;
	for (const v of vertices)
		str += `${v[0]} ${v[1]} ${v[2]}\n`;
	for (const f of faces)
		str += `${f.length} ${f.join(' ')}\n`;
	return str;
}

/**
 * Surface mesh built on a CMap2, with stable face and edge indices.
 *
 * - faces are indexed by their order in the OFF file (0..nbFaces-1)
 * - edges are indexed in order of first encounter while traversing faces in
 *   order, which makes them stable across save/load.
 *
 * Every face side (a "half-edge") is a CMap dart.
 */
export class MeshModel {
	constructor(vertices, faces) {
		this.vertices = vertices;
		this.offFaces = faces;

		const map = new CMap2();
		this.map = map;
		const position = map.addAttribute(map.vertex, 'position');

		for (const v of vertices) {
			const id = map.newCell(map.vertex);
			position[id] = new THREE.Vector3(v[0], v[1], v[2]);
		}
		this.position = position;

		map.setEmbeddings(map.vertex);
		this.faceDart = [];
		for (const face of faces) {
			let d = map.addFace(face.length, false);
			this.faceDart.push(d);
			for (const vid of face) {
				map.setEmbedding(map.vertex, d, vid);
				d = map.phi1[d];
			}
		}

		this.sewEdges();
		this.closeHoles();
		map.setEmbeddings(map.edge);
		map.setEmbeddings(map.face);

		// face index per CMap face cell (-1 for boundary faces)
		this.faceIndexOfCell = [];
		map.foreach(map.face, fd => { this.faceIndexOfCell[map.cell(map.face, fd)] = -1; });
		this.faceDart.forEach((fd, i) => { this.faceIndexOfCell[map.cell(map.face, fd)] = i; });

		// stable edge numbering
		this.edgeDart = [];
		this.edgeIndexOfCell = [];
		for (const fd of this.faceDart) {
			this.foreachFaceDart(fd, d => {
				const ec = map.cell(map.edge, d);
				if (this.edgeIndexOfCell[ec] === undefined) {
					this.edgeIndexOfCell[ec] = this.edgeDart.length;
					this.edgeDart.push(d);
				}
			});
		}

		this.computeGeometry();
	}

	/**
	 * Sews phi2 between darts of opposite directions on the same edge.
	 *
	 * Non-manifold edges (more than two faces) can only be sewn once: faces
	 * having many non-manifold edges (typically internal caps) are left
	 * unsewn, so their sides behave as borders. Inconsistently oriented
	 * neighbours are left unsewn too.
	 */
	sewEdges() {
		const map = this.map;
		const vertexOf = d => map.cell(map.vertex, d);
		const edges = new Map(); // "min-max" -> darts
		this.faceDart.forEach(fd => this.foreachFaceDart(fd, d => {
			const a = vertexOf(d), b = vertexOf(map.phi1[d]);
			const key = a < b ? a + '-' + b : b + '-' + a;
			if (!edges.has(key)) edges.set(key, []);
			edges.get(key).push(d);
		}));

		// number of non-manifold edges per face
		const faceOfDart = new Map();
		this.faceDart.forEach((fd, f) => this.foreachFaceDart(fd, d => faceOfDart.set(d, f)));
		const nmCount = new Array(this.faceDart.length).fill(0);
		this.nonManifoldEdges = 0;
		edges.forEach(darts => {
			if (darts.length > 2) {
				++this.nonManifoldEdges;
				darts.forEach(d => ++nmCount[faceOfDart.get(d)]);
			}
		});

		this.unsewnEdges = 0;
		edges.forEach(darts => {
			const sorted = darts.slice().sort((d0, d1) =>
				nmCount[faceOfDart.get(d0)] - nmCount[faceOfDart.get(d1)] || faceOfDart.get(d0) - faceOfDart.get(d1));
			const forward = sorted.filter(d => vertexOf(d) < vertexOf(map.phi1[d]));
			const backward = sorted.filter(d => vertexOf(d) > vertexOf(map.phi1[d]));
			const n = Math.min(forward.length, backward.length);
			for (let i = 0; i < n; ++i)
				map.sewPhi2(forward[i], backward[i]);
			if (darts.length === 2 && n === 0) ++this.unsewnEdges; // flipped neighbour
		});
	}

	/// Closes holes with boundary faces; refuses (instead of looping) on broken topology.
	closeHoles() {
		const map = this.map;
		const limit = map.nbDarts() + 10;
		const visited = new Set();
		map.foreachDart(d0 => {
			if (map.phi2[d0] !== d0 || visited.has(d0)) return;
			let d1 = d0, steps = 0;
			do {
				d1 = map.phi1[d1];
				while (map.phi2[d1] !== d1) {
					d1 = map.phi1[map.phi2[d1]];
					if (++steps > limit) throw new Error('unsupported mesh topology (could not close a hole)');
				}
				visited.add(d1);
				if (++steps > limit) throw new Error('unsupported mesh topology (could not close a hole)');
			} while (d1 !== d0);
		});
		map.close(true);
	}

	static fromOff(str) {
		const { vertices, faces, comments } = parseOff(str);
		const mesh = new MeshModel(vertices, faces);
		return { mesh, comments };
	}

	toOff() {
		return writeOff(this.vertices, this.offFaces);
	}

	get nbFaces() { return this.faceDart.length; }
	get nbEdges() { return this.edgeDart.length; }

	foreachFaceDart(fd, func) {
		let d = fd;
		do {
			func(d);
			d = this.map.phi1[d];
		} while (d !== fd);
	}

	/// face index of the face containing dart d (-1 if boundary)
	faceOf(d) { return this.faceIndexOfCell[this.map.cell(this.map.face, d)]; }
	edgeOf(d) { return this.edgeIndexOfCell[this.map.cell(this.map.edge, d)]; }
	phi2(d) { return this.map.phi2[d]; }
	phi1(d) { return this.map.phi1[d]; }
	phi_1(d) { return this.map.phi_1[d]; }
	vertexPos(d) { return this.position[this.map.cell(this.map.vertex, d)]; }

	/// darts of face f in order
	faceDarts(f) {
		const darts = [];
		this.foreachFaceDart(this.faceDart[f], d => darts.push(d));
		return darts;
	}

	/// the dart of face f lying on edge e (undefined if none)
	dartOfFaceOnEdge(f, e) {
		return this.faceDarts(f).find(d => this.edgeOf(d) === e);
	}

	/// faces on each side of edge e (-1 for boundary)
	edgeFaces(e) {
		const d = this.edgeDart[e];
		return [this.faceOf(d), this.faceOf(this.phi2(d))];
	}

	computeGeometry() {
		this.faceCenter = [];
		this.faceNormal = [];
		for (let f = 0; f < this.nbFaces; ++f) {
			const darts = this.faceDarts(f);
			const c = new THREE.Vector3();
			const n = new THREE.Vector3();
			darts.forEach(d => {
				const p = this.vertexPos(d);
				const q = this.vertexPos(this.phi1(d));
				c.add(p);
				// Newell's method
				n.x += (p.y - q.y) * (p.z + q.z);
				n.y += (p.z - q.z) * (p.x + q.x);
				n.z += (p.x - q.x) * (p.y + q.y);
			});
			this.faceCenter.push(c.divideScalar(darts.length));
			this.faceNormal.push(n.normalize());
		}

		this.edgeMid = [];
		this.edgeLength = [];
		for (const d of this.edgeDart) {
			const a = this.vertexPos(d), b = this.vertexPos(this.phi1(d));
			this.edgeMid.push(a.clone().add(b).multiplyScalar(0.5));
			this.edgeLength.push(a.distanceTo(b));
		}

		this.bbox = new THREE.Box3();
		this.position.forEach(p => p && this.bbox.expandByPoint(p));
		this.size = this.bbox.getSize(new THREE.Vector3()).length();
		this.meanEdgeLength = this.edgeLength.reduce((s, l) => s + l, 0) / Math.max(1, this.edgeLength.length);
	}
}
