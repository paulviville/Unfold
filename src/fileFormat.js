import { MeshModel, parseOff } from './meshModel.js';
import { PatchGraph, LABEL_ANCHORS, EDGE_GAP } from './patchGraph.js';
import { CALLOUT_MODES } from './callouts.js';

/**
 * Project file format (".off", still a valid OFF file).
 *
 * The mesh is stored as a plain OFF; the skeleton graph is appended as
 * comment lines, which regular OFF readers ignore:
 *
 *   OFF
 *   <nbVertices> <nbFaces> 0
 *   <x> <y> <z>                         (one line per vertex)
 *   <n> <v0> ... <vn-1>                  (one line per face)
 *   # UNFOLD 1
 *   # patch <id> <#rrggbb> <rootFace> [<x> <y> <angle>]
 *   # node <face> <parentFace> <edge>    (parents always listed before children)
 *   # labels <patchId> <edgeSize|-> <patchSize|-> <anchor> <dx> <dy> [<edgeAlong> <edgeAway>]   (sizes and offsets in mm)
 *   # edgelabel <patchId> <face> <edge> <size|-> <along|-> <away|->   (one edge number, mm; - = patch setting)
 *   # flapflip <edge> <edge> ...
 *   # settings <scale mm/unit> <flap height mm> <label size mm>
 *   # view3d <rx> <ry> <rz>              (object rotation in the 3D view, degrees)
 *   # group <groupId> <shown 0|1> <exploded 0|1> <patchId> ...   (groups A, B, C… in this order; none: all patches in A)
 *   # patchview <patchId> <shown 0|1> <exploded 0|1>   (3D (SVG) view, only for non-default patches)
 *   # svg3d <color|grey> <outlines|all|none> <explode distance, fraction of the mesh size> [<show rest of mesh 0|1> [<group explode distance> [<patch numbers merged|patches|none> <size px> [<whole mesh 0|1>]]]]
 *   # pages <paper> <portrait|landscape> <margin mm>  (page grid used by the PDF export)
 *
 * Faces are indexed by their order in the file, edges by order of first
 * appearance when walking the faces in order. The optional x y angle give
 * the patch placement in 2D mode.
 */

export const FORMAT_TAG = '# UNFOLD 1';

export function saveProject(graph, settings) {
	const mesh = graph.mesh;
	let str = mesh.toOff();
	str += FORMAT_TAG + '\n';
	for (const patch of graph.patches) {
		let line = `# patch ${patch.id} ${patch.color} ${patch.root}`;
		if (patch.transform) {
			const t = patch.transform;
			line += ` ${t.x} ${t.y} ${t.angle}`;
		}
		str += line + '\n';
	}
	for (const patch of graph.patches) {
		const l = patch.labels;
		if (l.edgeSize !== null || l.patchSize !== null || l.anchor !== 'center' || l.dx || l.dy || l.edgeAlong || l.edgeAway !== EDGE_GAP)
			str += `# labels ${patch.id} ${l.edgeSize ?? '-'} ${l.patchSize ?? '-'} ${l.anchor} ${l.dx} ${l.dy} ${l.edgeAlong} ${l.edgeAway}\n`;
	}
	for (const patch of graph.patches) {
		const faces = new Set(graph.patchFaces(patch.id));
		for (const [key, o] of Object.entries(patch.edgeLabels ?? {})) {
			const [f, e] = key.split(':');
			if (!faces.has(Number(f))) continue; // face no longer in the patch
			str += `# edgelabel ${patch.id} ${f} ${e} ${o.size ?? '-'} ${o.along ?? '-'} ${o.away ?? '-'}\n`;
		}
	}
	for (const patch of graph.patches) {
		for (const f of graph.patchFaces(patch.id)) {
			if (graph.faceParent[f] >= 0)
				str += `# node ${f} ${graph.faceParent[f]} ${graph.faceHinge[f]}\n`;
		}
	}
	if (graph.flapFlip.size)
		str += `# flapflip ${[...graph.flapFlip].join(' ')}\n`;
	if (settings)
		str += `# settings ${settings.scale} ${settings.flapHeight} ${settings.fontSize}\n`;
	const r = settings?.rotation;
	if (r && (r.x || r.y || r.z))
		str += `# view3d ${r.x} ${r.y} ${r.z}\n`;
	if (graph.groups.length > 1 || graph.groups.some(g => g.hidden || g.exploded))
		str += graph.groups.map(g => `# group ${g.id} ${g.hidden ? 0 : 1} ${g.exploded ? 1 : 0}` +
			graph.groupPatches(g.id).map(p => ' ' + p.id).join('') + '\n').join('');
	const view = graph.patches.filter(p => p.hidden || p.exploded);
	if (view.length)
		str += view.map(p => `# patchview ${p.id} ${p.hidden ? 0 : 1} ${p.exploded ? 1 : 0}\n`).join('');
	if (settings?.svgShading)
		str += `# svg3d ${settings.svgShading} ${settings.svgEdges} ${settings.svgExplode} ${settings.svgShowRest === false ? 0 : 1} ${settings.svgGroupExplode ?? 0.3} ${settings.svgLabels ?? 'merged'} ${settings.svgLabelSize ?? 15} ${settings.svgWholeMesh ? 1 : 0}\n`;
	if (settings?.pageFormat)
		str += `# pages ${settings.pageFormat} ${settings.pageOrientation} ${settings.pageMargin}\n`;
	return str;
}

/// Loads a project file or a plain mesh, given as an OFF string or as parsed geometry
/// ({vertices, faces, comments}, see meshFormats.js).
export function loadProject(source) {
	const { vertices, faces, comments = [] } = typeof source === 'string' ? parseOff(source) : source;
	const mesh = new MeshModel(vertices, faces);
	let settings = null;
	let rotation = null;
	let pages = null;
	let svg3d = null;
	const graph = new PatchGraph(mesh);
	const warnings = [];

	const nodes = [];
	const groups = [];
	for (const line of comments) {
		const parts = line.replace(/^#\s*/, '').split(/\s+/);
		switch (parts[0]) {
			case 'patch': {
				const [id, color, root, x, y, angle] = parts.slice(1);
				const patch = graph.createPatch(parseInt(root), color, parseInt(id));
				if (!patch) { warnings.push(`invalid patch: ${line}`); break; }
				if (x !== undefined)
					patch.transform = { x: parseFloat(x), y: parseFloat(y), angle: parseFloat(angle) };
				break;
			}
			case 'labels': {
				const [id, edgeSize, patchSize, anchor, dx, dy, edgeAlong, edgeAway] = parts.slice(1);
				const patch = graph.getPatch(parseInt(id));
				if (!patch) { warnings.push(`labels for unknown patch: ${line}`); break; }
				const size = s => (s === '-' || s === undefined ? null : parseFloat(s));
				patch.labels = {
					edgeSize: size(edgeSize), patchSize: size(patchSize),
					anchor: LABEL_ANCHORS.includes(anchor) ? anchor : 'center',
					dx: parseFloat(dx) || 0, dy: parseFloat(dy) || 0,
					edgeAlong: parseFloat(edgeAlong) || 0, edgeAway: edgeAway === undefined ? EDGE_GAP : parseFloat(edgeAway) || 0,
				};
				break;
			}
			case 'edgelabel': {
				const [id, f, e, ...values] = parts.slice(1);
				const patch = graph.getPatch(parseInt(id));
				if (!patch) { warnings.push(`edge label for unknown patch: ${line}`); break; }
				const [size, along, away] = values.map(v => (v === '-' || v === undefined || isNaN(parseFloat(v)) ? null : parseFloat(v)));
				patch.edgeLabels[`${parseInt(f)}:${parseInt(e)}`] = { size, along, away };
				break;
			}
			case 'group': {
				const [id, shown, exploded, ...members] = parts.slice(1).map(Number);
				if (!Number.isInteger(id)) { warnings.push(`invalid group: ${line}`); break; }
				groups.push({ id, hidden: shown === 0, exploded: exploded === 1, members });
				break;
			}
			case 'patchview': {
				const [id, visible, exploded] = parts.slice(1);
				const patch = graph.getPatch(parseInt(id));
				if (!patch) { warnings.push(`view settings for unknown patch: ${line}`); break; }
				patch.hidden = visible === '0';
				patch.exploded = exploded === '1';
				break;
			}
			case 'svg3d': {
				const [svgShading, svgEdges, explode, rest, groupExplode, labels, labelSize, whole] = parts.slice(1);
				svg3d = { svgShading, svgEdges, svgExplode: parseFloat(explode) || 0, svgShowRest: rest !== '0', svgWholeMesh: whole === '1' };
				if (groupExplode !== undefined) svg3d.svgGroupExplode = parseFloat(groupExplode) || 0;
				if (Object.values(CALLOUT_MODES).includes(labels)) svg3d.svgLabels = labels;
				if (parseFloat(labelSize) > 0) svg3d.svgLabelSize = parseFloat(labelSize);
				break;
			}
			case 'pages': {
				const [pageFormat, pageOrientation, margin] = parts.slice(1);
				pages = { pageFormat, pageOrientation, pageMargin: parseFloat(margin) || 0 };
				break;
			}
			case 'view3d': {
				const [x, y, z] = parts.slice(1).map(parseFloat);
				if ([x, y, z].every(Number.isFinite)) rotation = { x, y, z };
				break;
			}
			case 'node':
				nodes.push(parts.slice(1).map(Number));
				break;
			case 'flapflip':
				parts.slice(1).forEach(e => graph.flapFlip.add(parseInt(e)));
				break;
			case 'settings': {
				const [scale, flapHeight, fontSize] = parts.slice(1).map(parseFloat);
				if ([scale, flapHeight, fontSize].every(Number.isFinite))
					settings = { scale, flapHeight, fontSize };
				break;
			}
		}
	}

	// parents are normally listed first, but be tolerant to any order
	let remaining = nodes;
	while (remaining.length) {
		const next = remaining.filter(([f, parent, e]) => !graph.addNode(parent, f, e, true));
		if (next.length === remaining.length) {
			next.forEach(n => warnings.push(`invalid node: ${n.join(' ')}`));
			break;
		}
		remaining = next;
	}

	// groups: replace the default group A; patches listed in no group go to the first one
	if (groups.length) {
		graph.groups = [];
		for (const g of groups) {
			if (graph.getGroup(g.id)) { warnings.push(`duplicate group ${g.id}`); continue; }
			Object.assign(graph.createGroup(true, g.id), { hidden: g.hidden, exploded: g.exploded });
		}
		const first = graph.groups[0].id;
		graph.patches.forEach(p => { p.group = first; });
		for (const g of groups)
			for (const id of g.members) {
				const patch = graph.getPatch(id);
				if (patch) patch.group = g.id;
				else warnings.push(`group ${g.id}: unknown patch ${id}`);
			}
		// patch order inside each group: as listed
		const order = new Map();
		groups.forEach(g => g.members.forEach((id, i) => order.set(id, i)));
		graph.patches.sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
		graph.activeGroup = first;
	}

	if (warnings.length) console.warn(warnings);
	return { mesh, graph, warnings, settings, rotation, pages, svg3d };
}
