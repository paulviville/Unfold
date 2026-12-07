import * as THREE from '../CMapJS/Libs/three.module.js';
import { TrackballControls } from './trackball.js';
import { AxisGizmo } from './axisGizmo.js';
import { patchCallouts, calloutsSvg } from './callouts.js';

/**
 * "3D (SVG)" view: the patches of the mesh drawn as a vector image, seen
 * from an orbiting camera, with flat shading.
 *
 * Faces are projected and drawn back to front (painter's algorithm), each
 * followed by its edges, so the image is a plain SVG that can be exported
 * (e.g. for assembly instructions). Per patch, `patch.hidden` removes it
 * and `patch.exploded` pushes it away from the mesh by `explode`.
 */

export const SVG3D_SHADING = ['color', 'grey'];
export const SVG3D_EDGES = ['outlines', 'all', 'none'];

const GREY = '#d9d9d9';
const REST = '#f2f2f2'; // faces in no patch
const LIGHT = new THREE.Vector3(-0.4, 0.6, 1).normalize(); // view space, from the upper left
const AMBIENT = 0.35;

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

/// direction in which a patch moves when exploded (mesh space)
export function explodeDirection(graph, patchId) {
	const mesh = graph.mesh;
	const faces = graph.patchFaces(patchId);
	const n = new THREE.Vector3();
	const c = new THREE.Vector3();
	for (const f of faces) {
		n.add(mesh.faceNormal[f]);
		c.add(mesh.faceCenter[f]);
	}
	// average normal, unless the patch wraps around the mesh: then from the mesh center
	if (n.length() > faces.length * 0.3) return n.normalize();
	const dir = c.divideScalar(faces.length).sub(meshCenter(mesh));
	return dir.lengthSq() > 1e-12 ? dir.normalize() : n.normalize();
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
	const mesh = graph.mesh;
	camera.updateMatrixWorld();
	const view = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, matrix);
	const toScreen = v => {
		const p = v.clone().applyMatrix4(camera.projectionMatrix);
		return [(p.x + 1) / 2 * width, (1 - p.y) / 2 * height];
	};
	const normalMatrix = new THREE.Matrix3().getNormalMatrix(view);
	const fmt = x => (Math.round(x * 100) / 100).toString();

	const whole = options.wholeMesh;
	const faces = [];
	// patches, then (optionally) the faces in no patch, as a pseudo patch in light grey
	// a patch moves with its exploded group, plus its own offset when exploded inside the group
	const groupOffset = new Map(graph.groups.map(g => [g.id,
		g.exploded && options.groupExplode && !whole ? groupExplodeDirection(graph, g.id).multiplyScalar(options.groupExplode) : null]));
	const shownGroup = id => !graph.getGroup(id)?.hidden;
	const groups = graph.patches.filter(p => whole || (!p.hidden && shownGroup(p.group))).map(patch => {
		const own = patch.exploded && options.explode && !whole ? explodeDirection(graph, patch.id).multiplyScalar(options.explode) : null;
		const group = groupOffset.get(patch.group);
		return {
			id: patch.id,
			faces: graph.patchFaces(patch.id),
			color: options.shading === 'grey' ? GREY : patch.color,
			offset: own && group ? own.add(group) : own ?? group ?? null,
		};
	});
	if (options.showRest || whole) {
		const rest = [];
		for (let f = 0; f < mesh.nbFaces; ++f) if (graph.facePatch[f] === null) rest.push(f);
		groups.push({ id: null, faces: rest, color: whole && options.shading === 'grey' ? GREY : REST, offset: null });
	}
	for (const patch of groups) {
		const offset = patch.offset;
		const base = new THREE.Color(patch.color);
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
			const lit = AMBIENT + (1 - AMBIENT) * Math.max(0, (front ? normal : normal.negate()).dot(LIGHT));
			const color = base.clone().multiplyScalar(front ? lit : lit * 0.6);
			// edges of the face: patch outline, or fold between two faces of the patch
			const edges = darts.map((d, i) => {
				const g = mesh.faceOf(mesh.phi2(d));
				const inner = g >= 0 && graph.facePatch[g] === patch.id;
				return { i, j: (i + 1) % darts.length, inner };
			});
			faces.push({ patch: patch.id, depth: center.z, screen: pts.map(toScreen), color, edges });
		}
	}
	faces.sort((a, b) => a.depth - b.depth); // farthest first

	const out = [];
	if (options.background) out.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${options.background}"/>`);
	for (const face of faces) {
		const hex = '#' + face.color.getHexString();
		const points = face.screen.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ');
		const rest = face.patch === null;
		// the stroke in the fill color closes the hairline gaps between faces
		out.push(`<polygon${rest ? '' : ` data-patch="${face.patch}"`} points="${points}" fill="${hex}" stroke="${hex}" stroke-width="0.6" stroke-linejoin="round"/>`);
		if (whole) {
			for (const { i, j } of face.edges) {
				const [x1, y1] = face.screen[i], [x2, y2] = face.screen[j];
				out.push(`<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="#000" stroke-width="2.2" stroke-linecap="round"/>`);
			}
			continue;
		}
		if (options.edges === 'none') continue;
		if (rest) {
			// faces in no patch: thin grey edges only
			for (const { i, j } of face.edges) {
				const [x1, y1] = face.screen[i], [x2, y2] = face.screen[j];
				out.push(`<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="#b4b4b4" stroke-width="0.5"/>`);
			}
			continue;
		}
		const fold = '#' + face.color.clone().multiplyScalar(0.7).getHexString();
		for (const { i, j, inner } of face.edges) {
			if (inner && options.edges !== 'all') continue;
			const [x1, y1] = face.screen[i], [x2, y2] = face.screen[j];
			out.push(inner
				? `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="${fold}" stroke-width="0.7"/>`
				: `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="#111" stroke-width="1.3" stroke-linecap="round"/>`);
		}
	}
	if (options.labels && options.labels !== 'none')
		out.push(calloutsSvg(patchCallouts(graph, faces, options.labels, width, height), faces, width, height, options));
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n${out.join('\n')}\n</svg>`;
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
	 * Patch list shown over the view: one row per group and patch with "show"
	 * and "explode" check boxes, then buttons exploding / attaching every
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
			rows.push(row([`group ${graph.groupLabel(g.id)}`, box('group', g.id, 'shown', !g.hidden), box('group', g.id, 'exploded', g.exploded)],
				'group' + (g.hidden ? ' off' : '')));
			for (const p of patches)
				rows.push(row([
					`<span class="swatch" style="background:${p.color}"></span>${graph.patchLabel(p.id)}`,
					box('patch', p.id, 'shown', !p.hidden), box('patch', p.id, 'exploded', p.exploded),
				], 'patch' + (g.hidden ? ' off' : '')));
		}
		const used = graph.groups.filter(g => graph.groupPatches(g.id).length);
		this.list.innerHTML = graph.patches.length
			? `<table><tr><th></th><th>show</th><th>explode</th></tr>` +
				row(['<i>all groups</i>', box('all', '', 'shown', used.every(g => !g.hidden) && graph.patches.every(p => !p.hidden)),
					box('all', '', 'exploded', used.every(g => g.exploded))], 'group') +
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
				// show: every group and patch; explode: the groups
				if (field === 'shown') [...graph.groups, ...graph.patches].forEach(o => { o.hidden = !on; });
				else graph.groups.forEach(g => { g.exploded = on; });
			} else {
				const o = kind === 'group' ? graph.getGroup(Number(id)) : graph.getPatch(Number(id));
				if (field === 'shown') o.hidden = !on;
				else o.exploded = on;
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
