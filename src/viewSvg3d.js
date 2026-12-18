import * as THREE from '../CMapJS/Libs/three.module.js';
import { TrackballControls } from './trackball.js';
import { AxisGizmo } from './axisGizmo.js';
import { patchCallouts, calloutItems, calloutsSvg } from './callouts.js';
import { itemsSvg, escapeXml } from './drawing.js';
import { WHITE } from './patchGraph.js';

/**
 * "3D (SVG)" view: the patches of the mesh drawn as a vector image, seen
 * from an orbiting camera, with flat shading.
 *
 * Faces are projected and drawn back to front (painter's algorithm), each
 * followed by its edges, so the image is a plain SVG that can be exported
 * (e.g. for assembly instructions). Per patch, `patch.hidden` removes it,
 * `patch.exploded` pushes it away from the centroid of its group and
 * `patch.highlighted` draws it darker (the same flags on a group apply to all its patches).
 */

/// color: the patch colors; grey; colouring: the printed colours of the patches (on the outside, the inside stays white)
export const SVG3D_SHADING = ['color', 'grey', 'colouring'];
export const SVG3D_EDGES = ['outlines', 'all', 'none'];

const LIGHT = new THREE.Vector3(-0.4, 0.6, 1).normalize(); // view space, from the upper left
/// shading: ambient light, and brightness of the back of the faces
const STRONG = { ambient: 0.35, back: 0.6 };
/// of the greys: they stay light, so that the edges stand out and little ink is used
const SOFT = { ambient: 0.87, back: 0.9 };
const GREY = '#f8f8f8';
const REST = '#ffffff';       // faces in no patch
const WHOLE_GREY = '#d9d9d9'; // whole mesh, with the strong shading
const WHOLE_REST = '#f2f2f2';
const HIGHLIGHT_GREY = '#9a9a9a'; // highlighted patches, grey shading
const HIGHLIGHT_DARKEN = 0.55;    // highlighted patches, color shading

const meshCenter = mesh => {
	const box = new THREE.Box3();
	mesh.faceCenter.forEach(p => box.expandByPoint(p));
	return box.getCenter(new THREE.Vector3());
};

/// direction in which a group moves when exploded: from the mesh center to the group (mesh space)
export function groupExplodeDirection(graph, groupId) {
	const mesh = graph.mesh;
	const faces = graph.groupPatches(groupId).flatMap(p => graph.patchFaces(p.id));
	if (!faces.length) return new THREE.Vector3();
	const c = new THREE.Vector3(), n = new THREE.Vector3();
	for (const f of faces) {
		c.add(mesh.faceCenter[f]);
		n.add(mesh.faceNormal[f]);
	}
	const dir = c.divideScalar(faces.length).sub(meshCenter(mesh));
	// a group around the center: its average normal
	if (dir.length() < mesh.size * 0.02) dir.copy(n);
	return dir.lengthSq() > 1e-12 ? dir.normalize() : dir;
}

/// total area of some faces and their area-weighted center
function centroid(mesh, faces) {
	const center = new THREE.Vector3(), n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
	let area = 0;
	for (const f of faces) {
		const pts = mesh.faceDarts(f).map(d => mesh.vertexPos(d));
		n.set(0, 0, 0);
		for (let i = 2; i < pts.length; ++i)
			n.add(a.subVectors(pts[i - 1], pts[0]).cross(b.subVectors(pts[i], pts[0])));
		const w = n.length() / 2;
		center.addScaledVector(mesh.faceCenter[f], w);
		area += w;
	}
	return { area, center: area > 0 ? center.divideScalar(area) : center };
}

/**
 * Moves of the patches of a group when exploded (mesh space, for an explode
 * distance of 1): the patches spread around the centroid of the group, each in
 * proportion to its distance from it, so that patches behind one another also
 * separate. The farthest one moves by the whole distance.
 * @returns Map patch id -> THREE.Vector3
 */
export function patchExplodeOffsets(graph, groupId) {
	const mesh = graph.mesh;
	const patches = graph.groupPatches(groupId).map(p => {
		const faces = graph.patchFaces(p.id);
		return { id: p.id, faces, ...centroid(mesh, faces) };
	});
	const total = patches.reduce((s, p) => s + p.area, 0);
	const center = patches.reduce((s, p) => s.addScaledVector(p.center, p.area / (total || 1)), new THREE.Vector3());
	const offsets = patches.map(p => p.center.clone().sub(center));
	const radius = Math.max(...offsets.map(o => o.length()));
	return new Map(patches.map((p, i) => {
		const offset = offsets[i];
		if (offset.length() > mesh.size * 0.02) return [p.id, offset.divideScalar(radius)];
		// a patch at the centroid (alone in its group, for instance): along its average normal
		const n = p.faces.reduce((s, f) => s.add(mesh.faceNormal[f]), new THREE.Vector3());
		return [p.id, n.length() > 1e-6 ? n.normalize() : n];
	}));
}

/**
 * Which patches are shown, exploded, highlighted and left without a number, as sets of ids:
 * {shown, hidden, exploded, explodedGroups, highlighted, unlabelled}.
 * A patch neither shown nor hidden (created after a view was saved) is drawn like the faces in no patch.
 */
export function patchStates(graph) {
	const isShown = p => !p.hidden && !graph.getGroup(p.group)?.hidden;
	const ids = list => new Set(list.map(o => o.id));
	return {
		shown: ids(graph.patches.filter(isShown)),
		hidden: ids(graph.patches.filter(p => !isShown(p))),
		exploded: ids(graph.patches.filter(p => p.exploded)),
		explodedGroups: ids(graph.groups.filter(g => g.exploded)),
		highlighted: ids(graph.patches.filter(p => p.highlighted || graph.getGroup(p.group)?.highlighted)),
		unlabelled: ids(graph.patches.filter(p => p.unlabelled || graph.getGroup(p.group)?.unlabelled)),
	};
}

/**
 * Faces of the visible patches in image coordinates, farthest first:
 * [{patch (id or null), depth, screen: [[x, y]…], color, edges}].
 * @param matrix mesh space -> world (object rotation of the 3D view)
 * @param options see renderPatchesSvg
 * @param states see patchStates
 */
export function projectFaces(graph, camera, width, height, matrix, options, states) {
	const mesh = graph.mesh;
	camera.updateMatrixWorld();
	const view = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, matrix);
	const toScreen = v => {
		const p = v.clone().applyMatrix4(camera.projectionMatrix);
		return [(p.x + 1) / 2 * width, (1 - p.y) / 2 * height];
	};
	const normalMatrix = new THREE.Matrix3().getNormalMatrix(view);

	const whole = options.wholeMesh;
	const faces = [];
	// patches, then (optionally) the faces in no patch, as a pseudo patch in light grey
	// a patch moves with its exploded group, plus its own offset when exploded inside the group
	const groupOffset = new Map(graph.groups.map(g => [g.id,
		states.explodedGroups.has(g.id) && options.groupExplode && !whole ? groupExplodeDirection(graph, g.id).multiplyScalar(options.groupExplode) : null]));
	const patchOffsets = new Map(); // of the groups with exploded patches
	if (options.explode && !whole)
		for (const p of graph.patches)
			if (states.exploded.has(p.id) && !patchOffsets.has(p.group)) patchOffsets.set(p.group, patchExplodeOffsets(graph, p.group));
	const groups = graph.patches.filter(p => whole || states.shown.has(p.id)).map(patch => {
		const own = states.exploded.has(patch.id) ? patchOffsets.get(patch.group)?.get(patch.id).multiplyScalar(options.explode) : null;
		const group = groupOffset.get(patch.group);
		const highlighted = !whole && states.highlighted?.has(patch.id);
		const painted = options.shading === 'colouring';
		const base = painted ? patch.paint ?? WHITE : patch.color;
		const color = options.shading !== 'grey'
			? (highlighted ? '#' + new THREE.Color(base).multiplyScalar(HIGHLIGHT_DARKEN).getHexString() : base)
			: whole ? WHOLE_GREY : highlighted ? HIGHLIGHT_GREY : GREY;
		return {
			id: patch.id,
			faces: graph.patchFaces(patch.id),
			color,
			inside: painted ? (highlighted ? HIGHLIGHT_GREY : WHITE) : null, // color of the back of the faces
			soft: !whole && options.shading === 'grey',
			offset: own && group ? own.add(group) : own ?? group ?? null,
		};
	});
	if (options.showRest || whole) {
		const rest = [];
		const inPatch = id => id !== null && (whole || states.shown.has(id) || states.hidden.has(id));
		for (let f = 0; f < mesh.nbFaces; ++f) if (!inPatch(graph.facePatch[f])) rest.push(f);
		const color = !whole || options.shading === 'colouring' ? REST : options.shading === 'grey' ? WHOLE_GREY : WHOLE_REST;
		groups.push({ id: null, faces: rest, color, soft: !whole, offset: null });
	}
	for (const patch of groups) {
		const offset = patch.offset;
		const base = new THREE.Color(patch.color);
		const inside = patch.inside ? new THREE.Color(patch.inside) : base;
		const { ambient, back } = patch.soft ? SOFT : STRONG;
		for (const f of patch.faces) {
			const darts = mesh.faceDarts(f);
			const pts = darts.map(d => {
				const p = mesh.vertexPos(d).clone();
				if (offset) p.add(offset);
				return p.applyMatrix4(view);
			});
			if (pts.some(p => p.z > -camera.near)) continue; // behind the camera
			const center = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(pts.length);
			const normal = mesh.faceNormal[f].clone().applyMatrix3(normalMatrix).normalize();
			// facing the camera when the normal points toward it (camera at the view space origin)
			const front = normal.dot(center) < 0;
			const lit = ambient + (1 - ambient) * Math.max(0, (front ? normal : normal.negate()).dot(LIGHT));
			const color = front ? base.clone().multiplyScalar(lit) : inside.clone().multiplyScalar(lit * back);
			// edges of the face: patch outline, or fold between two faces of the patch
			const edges = darts.map((d, i) => {
				const g = mesh.faceOf(mesh.phi2(d));
				const inner = g >= 0 && graph.facePatch[g] === patch.id;
				return { i, j: (i + 1) % darts.length, inner };
			});
			faces.push({ patch: patch.id, depth: center.z, screen: pts.map(toScreen), color, soft: patch.soft, edges });
		}
	}
	return faces.sort((a, b) => a.depth - b.depth); // farthest first
}

/// drawing items of projected faces, each followed by its edges
export function faceItems(faces, options) {
	const out = [];
	for (const face of faces) {
		const hex = '#' + face.color.getHexString();
		const rest = face.patch === null;
		const line = ({ i, j }, stroke, width, round = false) =>
			out.push({ type: 'line', a: face.screen[i], b: face.screen[j], stroke, width, round });
		// the stroke in the fill color closes the hairline gaps between faces
		out.push({ type: 'polygon', points: face.screen, fill: hex, stroke: hex, width: 0.6, patch: face.patch });
		if (options.wholeMesh) {
			face.edges.forEach(e => line(e, '#000', 2.2, true));
			continue;
		}
		if (options.edges === 'none') continue;
		if (rest) {
			// faces in no patch: thin grey edges only
			face.edges.forEach(e => line(e, '#999999', 0.5));
			continue;
		}
		const fold = face.soft ? '#666666' : '#' + face.color.clone().multiplyScalar(0.7).getHexString();
		for (const e of face.edges) {
			if (!e.inner) line(e, '#111', 1.3, true);
			else if (options.edges === 'all') line(e, fold, 0.7);
		}
	}
	return out;
}

/**
 * SVG markup of the visible patches.
 * @param matrix mesh space -> world (object rotation of the 3D view)
 * @param options {shading, edges, explode (patch offset, mesh units), groupExplode (group offset, mesh units),
 *   showRest (faces in no patch, light grey), background,
 *   wholeMesh (every face, assembled, hidden and exploded ignored, with all edges in thick black),
 *   labels (CALLOUT_MODES), labelSize (px), labelLeft (px kept free left of the labels)}
 */
export function renderPatchesSvg(graph, camera, width, height, matrix, options) {
	const states = patchStates(graph);
	const faces = projectFaces(graph, camera, width, height, matrix, options, states);
	const out = [];
	if (options.background) out.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${options.background}"/>`);
	out.push(itemsSvg(faceItems(faces, options)));
	if (options.labels && options.labels !== 'none') {
		const none = new Set();
		const callouts = patchCallouts(graph, faces, options.wholeMesh ? none : states.exploded,
			options.wholeMesh ? none : states.explodedGroups, options.labels, [0, 0, width, height], states.unlabelled);
		out.push(calloutsSvg(calloutItems(callouts, drawingBox(faces)[0], height, options)));
	}
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n${out.join('\n')}\n</svg>`;
}

/// [left, top, right, bottom] of projected faces
export function drawingBox(faces) {
	const box = [Infinity, Infinity, -Infinity, -Infinity];
	for (const { screen } of faces) for (const [x, y] of screen) {
		box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
		box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
	}
	return box;
}

export class ViewSvg3D {
	/**
	 * @param pane container element
	 * @param source () => {graph, matrix, options}: what to draw
	 */
	constructor(pane, source) {
		this.pane = pane;
		this.source = source;
		this.host = document.createElement('div');
		this.host.className = 'svg3d-host';
		pane.prepend(this.host);
		this.camera = new THREE.PerspectiveCamera(45, 1, 0.001, 1000);
		this.controls = new TrackballControls(this.camera, this.host);
		// axes of the object (rotation of the 3D view included)
		this.axes = new AxisGizmo(pane, this.camera,
			() => new THREE.Quaternion().setFromRotationMatrix(this.source().matrix),
			(dir, up) => this.controls.align(dir, up));
		this.controls.addEventListener('change', () => this.requestRender());
		new ResizeObserver(() => this.requestRender()).observe(pane);
		this.placed = false; // has a viewpoint on the current mesh (see copyView)
		this.pending = false;
	}

	get visible() { return !this.pane.classList.contains('hidden'); }

	/// same viewpoint as another camera / orbit target
	copyView(camera, target) {
		this.camera.position.copy(camera.position);
		this.camera.quaternion.copy(camera.quaternion);
		this.camera.up.copy(camera.up);
		this.camera.near = camera.near;
		this.camera.far = camera.far;
		this.controls.target.copy(target);
		this.placed = true;
		this.controls.update();
		this.requestRender();
	}

	requestRender() {
		if (this.pending) return;
		this.pending = true;
		requestAnimationFrame(() => {
			this.pending = false;
			this.render();
		});
	}

	render() {
		if (!this.visible) return;
		this.host.innerHTML = this.markup(this.pane.clientWidth, this.pane.clientHeight);
		this.axes.update();
	}

	/// viewpoint relative to the object, whatever its rotation: {camera: [position, quaternion], distance (to the target), width, height}
	viewpoint() {
		const q = new THREE.Quaternion(), p = new THREE.Vector3();
		this.camera.updateMatrixWorld();
		this.source().matrix.clone().invert().multiply(this.camera.matrixWorld).decompose(p, q, new THREE.Vector3());
		return {
			camera: [...p.toArray(), ...q.toArray()],
			distance: this.camera.position.distanceTo(this.controls.target),
			width: this.pane.clientWidth || 1200, height: this.pane.clientHeight || 900,
		};
	}

	/// goes back to a viewpoint()
	setViewpoint({ camera, distance }) {
		const local = new THREE.Matrix4().compose(
			new THREE.Vector3().fromArray(camera), new THREE.Quaternion().fromArray(camera, 3), new THREE.Vector3(1, 1, 1));
		const world = this.source().matrix.clone().multiply(local);
		const axis = i => new THREE.Vector3().setFromMatrixColumn(world, i);
		this.camera.position.setFromMatrixPosition(world);
		this.camera.up.copy(axis(1));
		this.controls.target.copy(this.camera.position).addScaledVector(axis(2), -distance);
		this.placed = true;
		this.controls.update();
	}

	/// SVG of the current view at the given size (px)
	markup(width, height, extra = {}) {
		if (!width || !height) return '';
		this.camera.aspect = width / height;
		this.camera.updateProjectionMatrix();
		const { graph, matrix, options } = this.source();
		// the labels stay clear of the patch list
		const labelLeft = this.list ? this.list.offsetLeft + this.list.offsetWidth : 0;
		return renderPatchesSvg(graph, this.camera, width, height, matrix, { labelLeft, ...options, ...extra });
	}

	/**
	 * Patch list shown over the view: one row per group and patch with "show",
	 * "explode", "highlight" and "number" check boxes, then buttons exploding / attaching every
	 * patch. onChange() is called after any change.
	 */
	updateList(graph, onChange) {
		if (!this.list) {
			this.list = document.createElement('div');
			this.list.className = 'svg3d-list';
			this.pane.append(this.list);
		}
		const row = (cells, cls = '') => `<tr class="${cls}">${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
		const box = (kind, id, field, checked) =>
			`<input type="checkbox" data-kind="${kind}" data-id="${id}" data-field="${field}"${checked ? ' checked' : ''}>`;
		const rows = [];
		for (const g of graph.groups) {
			const patches = graph.groupPatches(g.id);
			if (!patches.length) continue;
			rows.push(row([`group ${escapeXml(graph.groupLabel(g.id))}`, box('group', g.id, 'shown', !g.hidden), box('group', g.id, 'exploded', g.exploded),
				box('group', g.id, 'highlighted', g.highlighted), box('group', g.id, 'labelled', !g.unlabelled)],
				'group' + (g.hidden ? ' off' : '')));
			for (const p of patches)
				rows.push(row([
					`<span class="swatch" style="background:${p.color}"></span>${escapeXml(graph.patchLabel(p.id))}`,
					box('patch', p.id, 'shown', !p.hidden), box('patch', p.id, 'exploded', p.exploded),
					box('patch', p.id, 'highlighted', p.highlighted || g.highlighted),
					box('patch', p.id, 'labelled', !p.unlabelled && !g.unlabelled),
				], 'patch' + (g.hidden ? ' off' : '')));
		}
		const used = graph.groups.filter(g => graph.groupPatches(g.id).length);
		this.list.innerHTML = graph.patches.length
			? `<table><tr><th></th><th>show</th><th>explode</th><th>highlight</th><th title="Patch number shown">number</th></tr>` +
				row(['<i>all groups</i>', box('all', '', 'shown', used.every(g => !g.hidden) && graph.patches.every(p => !p.hidden)),
					box('all', '', 'exploded', used.every(g => g.exploded)), box('all', '', 'highlighted', used.every(g => g.highlighted)),
					box('all', '', 'labelled', used.every(g => !g.unlabelled) && graph.patches.every(p => !p.unlabelled))], 'group') +
				rows.join('') + '</table><div class="buttons">patches: ' +
				'<button data-explode="1">explode all</button> <button data-explode="">attach all</button></div>'
			: '<i>no patches</i>';
		this.list.onclick = e => {
			const explode = e.target.dataset.explode;
			if (explode === undefined) return;
			graph.patches.forEach(p => { p.exploded = !!explode; });
			onChange();
		};
		this.list.onchange = e => {
			const { kind, id, field } = e.target.dataset;
			if (!field) return;
			const on = e.target.checked;
			if (kind === 'all') {
				// show, highlight, number: every group and patch; explode: the groups
				if (field === 'shown') [...graph.groups, ...graph.patches].forEach(o => { o.hidden = !on; });
				else if (field === 'labelled') [...graph.groups, ...graph.patches].forEach(o => { o.unlabelled = !on; });
				else if (field === 'highlighted') [...graph.groups, ...graph.patches].forEach(o => { o.highlighted = on; });
				else graph.groups.forEach(g => { g.exploded = on; });
			} else {
				const o = kind === 'group' ? graph.getGroup(Number(id)) : graph.getPatch(Number(id));
				if (field === 'shown') o.hidden = !on;
				else if (field === 'labelled') {
					o.unlabelled = !on;
					// like highlight: a group's patches follow; a patch numbered again in an unnumbered group: the group lets the others go
					if (kind === 'group') graph.groupPatches(o.id).forEach(p => { p.unlabelled = !on; });
					else if (on) {
						const g = graph.getGroup(o.group);
						if (g?.unlabelled) {
							g.unlabelled = false;
							graph.groupPatches(g.id).forEach(p => { p.unlabelled = p.id !== o.id; });
						}
					}
				} else if (field === 'highlighted') {
					o.highlighted = on;
					// a group: its patches follow; a patch turned off in a highlighted group: the group lets the others go
					if (kind === 'group') graph.groupPatches(o.id).forEach(p => { p.highlighted = on; });
					else if (!on) {
						const g = graph.getGroup(o.group);
						if (g?.highlighted) {
							g.highlighted = false;
							graph.groupPatches(g.id).forEach(p => { p.highlighted = p.id !== o.id; });
						}
					}
				} else o.exploded = on;
			}
			onChange();
		};
	}

	/// patch id under a pointer event, or null
	pickPatch(event) {
		// the element under the pointer (event.target is the host when the controls captured the pointer)
		const el = document.elementFromPoint(event.clientX, event.clientY);
		const id = el?.dataset?.patch;
		return id === undefined ? null : Number(id);
	}
}
