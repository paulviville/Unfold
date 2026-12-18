import { MeshModel, parseOff } from './meshModel.js';
import { PatchGraph, LABEL_ANCHORS, EDGE_GAP, isPainted } from './patchGraph.js';
import { CALLOUT_MODES } from './callouts.js';
import { SVG3D_SHADING, SVG3D_EDGES } from './viewSvg3d.js';
import { Booklet, FLIP_MODES, MAX_PAGES } from './booklet.js';
import { GUIDES } from './guides.js';
import { Cover, COVER_FORMATS } from './cover.js';
import { SIDES } from './unfold.js';
import { FILL_MODES } from './printLayout.js';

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
 *   # paint <patchId> <#rrggbb>          (printed colour of the patch, only when not white)
 *   # labels <patchId> <edgeSize|-> <patchSize|-> <anchor> <dx> <dy> [<edgeAlong> <edgeAway>]   (sizes and offsets in mm)
 *   # edgelabel <patchId> <face> <edge> <size|-> <along|-> <away|->   (one edge number, mm; - = patch setting)
 *   # flapflip <edge> <edge> ...
 *   # settings <scale mm/unit> <flap height mm> <label size mm> [<outside|inside>]   (side of the patches drawn in 2D)
 *   # view3d <rx> <ry> <rz>              (object rotation in the 3D view, degrees)
 *   # group <groupId> <shown 0|1> <exploded 0|1> <patchId> ...   (groups A, B, C… in this order; none: all patches in A)
 *   # groupname <groupId> <name>           (only for renamed groups)
 *   # patchview <patchId> <shown 0|1> <exploded 0|1> [<highlighted 0|1> [<numbered 0|1>]]   (3D (SVG) view, only for non-default patches)
 *   # highlightgroups <groupId> ...        (3D (SVG) view: groups drawn darker)
 *   # unlabelledgroups <groupId> ...       (3D (SVG) view: groups without patch numbers)
 *   # svg3d <color|grey> <outlines|all|none> <explode distance, fraction of the mesh size> [<show rest of mesh 0|1> [<group explode distance> [<patch numbers merged|patches|none> <size px> [<whole mesh 0|1>]]]]
 *   # pages <paper> <portrait|landscape> <margin mm>  (page grid used by the PDF export)
 *   # fill <colouring|white> <back side expansion mm> <long|short>   (faces of the 2D SVG / PDF; inside: colours on the back, printed flipped on that edge)
 *   # booklet {pages, margin, numbers, flip, ownTitle}   (JSON, see booklet.js)
 *   # picture {page, x, y, w, h, view}     (JSON, one line per picture of the booklet, the last ones in front; guide: its name, instead of view)
 *   # cover {format, orientation, margin, ownTitle}   (JSON, cover page, see cover.js)
 *   # coverpicture {x, y, w, h, view}      (JSON, one line per picture of the cover page)
 *
 * Faces are indexed by their order in the file, edges by order of first
 * appearance when walking the faces in order. The optional x y angle give
 * the patch placement in 2D mode.
 */

export const FORMAT_TAG = '# UNFOLD 1';

export function saveProject(graph, settings, booklet = null, cover = null) {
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
	for (const patch of graph.patches)
		if (isPainted(patch)) str += `# paint ${patch.id} ${patch.paint}\n`;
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
		str += `# settings ${settings.scale} ${settings.flapHeight} ${settings.fontSize} ${settings.side ?? 'outside'}\n`;
	const r = settings?.rotation;
	if (r && (r.x || r.y || r.z))
		str += `# view3d ${r.x} ${r.y} ${r.z}\n`;
	// a single default group is left out, unless something refers to its id
	if (graph.groups.length > 1 || graph.groups.some(g => g.hidden || g.exploded || g.name || g.id !== 1))
		str += graph.groups.map(g => `# group ${g.id} ${g.hidden ? 0 : 1} ${g.exploded ? 1 : 0}` +
			graph.groupPatches(g.id).map(p => ' ' + p.id).join('') + '\n').join('');
	for (const g of graph.groups)
		if (g.name) str += `# groupname ${g.id} ${g.name}\n`;
	const lit = graph.groups.filter(g => g.highlighted);
	if (lit.length) str += `# highlightgroups ${lit.map(g => g.id).join(' ')}\n`;
	const bare = graph.groups.filter(g => g.unlabelled);
	if (bare.length) str += `# unlabelledgroups ${bare.map(g => g.id).join(' ')}\n`;
	const view = graph.patches.filter(p => p.hidden || p.exploded || p.highlighted || p.unlabelled);
	if (view.length)
		str += view.map(p => `# patchview ${p.id} ${p.hidden ? 0 : 1} ${p.exploded ? 1 : 0} ${p.highlighted ? 1 : 0} ${p.unlabelled ? 0 : 1}\n`).join('');
	if (settings?.svgShading)
		str += `# svg3d ${settings.svgShading} ${settings.svgEdges} ${settings.svgExplode} ${settings.svgShowRest === false ? 0 : 1} ${settings.svgGroupExplode ?? 0.3} ${settings.svgLabels ?? 'merged'} ${settings.svgLabelSize ?? 15} ${settings.svgWholeMesh ? 1 : 0}\n`;
	if (settings?.pageFormat)
		str += `# pages ${settings.pageFormat} ${settings.pageOrientation} ${settings.pageMargin}\n`;
	if (settings?.fill)
		str += `# fill ${settings.fill} ${settings.bleed ?? 1} ${settings.duplexFlip ?? 'long'}\n`;
	if (booklet) str += saveBooklet(booklet, graph);
	if (cover) str += saveCover(cover, graph);
	return str;
}

const json = o => JSON.stringify(o, (key, v) => (typeof v === 'number' ? Number(v.toPrecision(8)) : v));

/// a saved view, without the patches and groups deleted since: their ids may be used again once the project is loaded
function savedView(view, graph) {
	const known = list => id => list.some(o => o.id === id);
	const patch = known(graph.patches), group = known(graph.groups);
	const ids = { explodedGroups: view.explodedGroups.filter(group) };
	for (const key of ['shown', 'hidden', 'exploded', 'highlighted', 'unlabelled']) ids[key] = (view[key] ?? []).filter(patch);
	return { ...view, ...ids };
}

function saveCover(cover, graph) {
	const { format, orientation, margin, ownTitle } = cover;
	return `# cover ${json({ format, orientation, margin, ownTitle })}\n` +
		cover.pictures.map(({ x, y, w, h, view }) => `# coverpicture ${json({ x, y, w, h, view: savedView(view, graph) })}\n`).join('');
}

function saveBooklet(booklet, graph) {
	const { pages, margin, numbers, flip, ownTitle } = booklet;
	return `# booklet ${json({ pages, margin, numbers, flip, ownTitle })}\n` + booklet.pictures.map(({ page, x, y, w, h, view, guide }) =>
		guide ? `# picture ${json({ page, x, y, w, h, guide })}\n` : `# picture ${json({ page, x, y, w, h, view: savedView(view, graph) })}\n`).join('');
}

const parse = line => { try { return JSON.parse(line.slice(line.indexOf('{'))); } catch { return null; } };
const numbers = list => Array.isArray(list) && list.every(Number.isFinite);

/// a saved view of the 3D (SVG) view, as written by recordView
const validView = v => v && numbers(v.camera) && v.camera.length === 7 && numbers([v.distance, v.width, v.height, v.explode, v.groupExplode, v.labelSize]) &&
	v.width > 0 && v.height > 0 && v.labelSize > 0 && [v.shown, v.hidden, v.exploded, v.explodedGroups, v.highlighted ?? [], v.unlabelled ?? []].every(numbers) &&
	SVG3D_SHADING.includes(v.shading) && SVG3D_EDGES.includes(v.edges) && Object.values(CALLOUT_MODES).includes(v.labels);

/// Cover page read from its lines (null: none); invalid pictures are left out
function loadCover(settings, pictures, warnings) {
	if (!settings && !pictures.length) return null;
	const cover = new Cover();
	const s = settings && parse(settings);
	if (settings && !s) warnings.push(`invalid cover: ${settings}`);
	if (s) {
		if (COVER_FORMATS[s.format]) cover.format = s.format;
		if (['portrait', 'landscape'].includes(s.orientation)) cover.orientation = s.orientation;
		if (s.margin >= 0 && s.margin <= 30) cover.margin = Number(s.margin);
		if (typeof s.ownTitle === 'string') cover.ownTitle = s.ownTitle;
	}
	for (const line of pictures) {
		const p = parse(line);
		if (!p || !numbers([p.x, p.y, p.w, p.h]) || !validView(p.view)) { warnings.push(`invalid cover picture: ${line.slice(0, 80)}`); continue; }
		const picture = { id: cover.nextId++, view: p.view, page: 0, x: p.x, y: p.y, w: p.w, h: p.h };
		cover.keepInside(picture);
		cover.pictures.push(picture);
	}
	return cover;
}

/// Booklet read from its lines; invalid pictures are left out
function loadBooklet(settings, pictures, warnings) {
	const booklet = new Booklet();
	const s = settings && parse(settings);
	if (settings && !s) warnings.push(`invalid booklet: ${settings}`);
	if (s) {
		if (Number.isInteger(s.pages) && s.pages >= 4 && s.pages <= MAX_PAGES && s.pages % 4 === 0) booklet.pages = s.pages;
		if (s.margin >= 0 && s.margin <= 30) booklet.margin = Number(s.margin);
		if (Object.values(FLIP_MODES).includes(s.flip)) booklet.flip = s.flip;
		if (typeof s.ownTitle === 'string') booklet.ownTitle = s.ownTitle;
		booklet.numbers = s.numbers !== false;
	}
	for (const line of pictures) {
		const p = parse(line), guide = p?.guide;
		const placed = p && Number.isInteger(p.page) && p.page >= 0 && p.page < booklet.pages && numbers([p.x, p.y, p.w, p.h]);
		const valid = placed && guide ? GUIDES.includes(guide) && !booklet.pictures.some(q => q.guide === guide) : placed && validView(p.view);
		if (!valid) { warnings.push(`invalid picture: ${line.slice(0, 80)}`); continue; }
		const picture = { id: booklet.nextId++, ...(guide ? { guide } : { view: p.view }), page: p.page, x: p.x, y: p.y, w: p.w, h: p.h };
		booklet.keepInside(picture);
		booklet.pictures.push(picture);
	}
	booklet.addGuides();
	return booklet;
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
	let print = null;
	const paints = [];
	const graph = new PatchGraph(mesh);
	const warnings = [];

	const nodes = [];
	const groups = [];
	const groupNames = [];
	const highlightGroups = [];
	const unlabelledGroups = [];
	let bookletLine = null;
	const pictureLines = [];
	let coverLine = null;
	const coverPictureLines = [];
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
			case 'groupname':
				groupNames.push({ id: parseInt(parts[1]), name: parts.slice(2).join(' '), line });
				break;
			case 'patchview': {
				const [id, visible, exploded, highlighted, numbered] = parts.slice(1);
				const patch = graph.getPatch(parseInt(id));
				if (!patch) { warnings.push(`view settings for unknown patch: ${line}`); break; }
				patch.hidden = visible === '0';
				patch.exploded = exploded === '1';
				patch.highlighted = highlighted === '1';
				patch.unlabelled = numbered === '0';
				break;
			}
			case 'highlightgroups':
				highlightGroups.push(...parts.slice(1).map(Number));
				break;
			case 'unlabelledgroups':
				unlabelledGroups.push(...parts.slice(1).map(Number));
				break;
			case 'svg3d': {
				const [svgShading, svgEdges, explode, rest, groupExplode, labels, labelSize, whole] = parts.slice(1);
				svg3d = { svgShading, svgEdges, svgExplode: parseFloat(explode) || 0, svgShowRest: rest !== '0', svgWholeMesh: whole === '1' };
				if (groupExplode !== undefined) svg3d.svgGroupExplode = parseFloat(groupExplode) || 0;
				if (Object.values(CALLOUT_MODES).includes(labels)) svg3d.svgLabels = labels;
				if (parseFloat(labelSize) > 0) svg3d.svgLabelSize = parseFloat(labelSize);
				break;
			}
			case 'paint': {
				const [id, color] = parts.slice(1);
				if (/^#[0-9a-f]{6}$/i.test(color ?? '')) paints.push({ id: parseInt(id), color: color.toLowerCase(), line });
				else warnings.push(`invalid paint: ${line}`);
				break;
			}
			case 'fill': {
				const [fill, bleed, flip] = parts.slice(1);
				print = {};
				if (FILL_MODES.includes(fill)) print.fill = fill;
				if (parseFloat(bleed) >= 0) print.bleed = parseFloat(bleed);
				if (Object.values(FLIP_MODES).includes(flip)) print.duplexFlip = flip;
				break;
			}
			case 'pages': {
				const [pageFormat, pageOrientation, margin] = parts.slice(1);
				pages = { pageFormat, pageOrientation, pageMargin: parseFloat(margin) || 0 };
				break;
			}
			case 'booklet':
				bookletLine = line;
				break;
			case 'picture':
				pictureLines.push(line);
				break;
			case 'cover':
				coverLine = line;
				break;
			case 'coverpicture':
				coverPictureLines.push(line);
				break;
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
					settings = { scale, flapHeight, fontSize, side: SIDES.includes(parts[4]) ? parts[4] : 'outside' };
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

	// set directly: renameGroup would refuse the default letter of a group whose own name comes later
	for (const { id, name, line } of groupNames) {
		const group = graph.getGroup(id);
		if (group && name && !graph.groups.some(g => g !== group && g.name === name)) group.name = name;
		else warnings.push(`invalid group name: ${line}`);
	}

	for (const id of highlightGroups) {
		const group = graph.getGroup(id);
		if (group) group.highlighted = true;
		else warnings.push(`highlight of unknown group ${id}`);
	}
	for (const id of unlabelledGroups) {
		const group = graph.getGroup(id);
		if (group) group.unlabelled = true;
		else warnings.push(`numbers off for unknown group ${id}`);
	}

	for (const { id, color, line } of paints) {
		const patch = graph.getPatch(id);
		if (patch) patch.paint = color;
		else warnings.push(`paint of unknown patch: ${line}`);
	}

	const booklet = loadBooklet(bookletLine, pictureLines, warnings);
	const cover = loadCover(coverLine, coverPictureLines, warnings);
	if (warnings.length) console.warn(warnings);
	return { mesh, graph, warnings, settings, rotation, pages, svg3d, print, booklet, cover };
}
