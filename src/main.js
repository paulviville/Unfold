import * as THREE from '../CMapJS/Libs/three.module.js';
import { OrbitControls } from '../CMapJS/Libs/OrbitsControls.js';
import { TransformControls } from '../CMapJS/Libs/TransformControls.js';

import * as presets from './meshes.js';
import { loadProject, saveProject } from './fileFormat.js';
import { exportSvg } from './svgExport.js';
import { exportPdf } from './pdfExport.js';
import { parseMeshFile, MESH_EXTENSIONS } from './meshFormats.js';
import { PatchGraph, defaultLabels } from './patchGraph.js';
import { autoArrange, unfoldAll, edgeKey } from './unfold.js';
import { pageSpec, patchPrintBox, crossesPages, arrangeOnPages } from './pageGrid.js';
import { View3D } from './view3d.js';
import { View2D } from './view2d.js';
import { ViewSvg3D } from './viewSvg3d.js';
import { TrackballControls } from './trackball.js';
import { AxisGizmo } from './axisGizmo.js';
import { createGui } from './gui.js';

const MESH_PRESETS = Object.fromEntries(
	Object.entries(presets).map(([name, off]) => [name.replace(/_off$/, ''), off]));

/// rounds to 1, 2 or 5 times a power of ten
function niceScale(x) {
	const p = 10 ** Math.floor(Math.log10(x));
	const m = x / p;
	return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

const CLICK_TOLERANCE = 5; // px
const isTextField = el => el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type !== 'checkbox');
const DEG = Math.PI / 180;

/// views, in the order of the Tab key: name in the sidebar -> state.layout
const LAYOUTS = { '3D': '3D', '2D': '2D', 'side by side': 'split', '3D (SVG)': 'svg' };

const HELP = {
	Add: '3D · Add: click a grey face to start a patch · click an edge next to a patch to extend it',
	Delete: '3D · Delete: click a face to remove it and all its children (a root removes the whole patch)',
	Select: '3D · Select: click a face to select its patch',
	keys3D: '3D · hold Shift: click deletes · hold G: click a patch to move it to the selected group · hold Space: rotation gizmo · drag: turn (trackball), right drag: pan · click an axis of the corner gizmo to look along it',
	'2D': '2D: click a patch to move it (T: translate, R: rotate, Esc: deselect) · hold G: click a patch to move it to the selected group · Shift+click a cut edge to flip its flap · Alt+click an edge to place its number · drag to pan, wheel to zoom',
	svg: '3D (SVG): drag to turn (trackball), right drag to pan, wheel to zoom · click an axis of the corner gizmo to look along it · hold G: click a patch to move it to the selected group · click a patch to explode / attach it, Shift+click: its group · Ctrl+click to hide it, Ctrl+Shift+click: its group · check boxes: show and explode groups and patches',
};

/// settings saved with a project, reset when another mesh is loaded (the paper, a printer setting, is kept)
const PROJECT_DEFAULTS = {
	flapHeight: 6,       // mm
	fontSize: 3.5,       // mm
	// 3D (SVG) view
	svgShading: 'grey',  // color | grey
	svgEdges: 'outlines', // outlines | all | none
	svgExplode: 0.15,    // exploded patch offset, fraction of the mesh size
	svgGroupExplode: 0.3, // exploded group offset, fraction of the mesh size
	svgShowRest: true,   // faces in no patch drawn in light grey
	svgWholeMesh: false, // the assembled mesh, all edges in thick black
	svgLabels: 'merged', // patch numbers: merged (attached patches share one) | patches | none
	svgLabelSize: 15,    // px
};

/// A canvas with its own renderer, scene and camera
class Viewport {
	constructor(pane, camera, background) {
		this.pane = pane;
		this.camera = camera;
		this.renderer = new THREE.WebGLRenderer({ antialias: true });
		this.renderer.setPixelRatio(window.devicePixelRatio);
		this.canvas = this.renderer.domElement;
		pane.prepend(this.canvas);
		this.scene = new THREE.Scene();
		this.scene.background = new THREE.Color(background);
		this.onResize = () => {};
		new ResizeObserver(() => this.resize()).observe(pane);
	}

	get visible() { return !this.pane.classList.contains('hidden'); }
	get width() { return this.pane.clientWidth; }
	get height() { return this.pane.clientHeight; }

	resize() {
		if (!this.visible || !this.width || !this.height) return;
		this.renderer.setSize(this.width, this.height);
		this.onResize(this.width, this.height);
	}

	/// normalized device coordinates of a pointer event
	ndc(event) {
		const r = this.canvas.getBoundingClientRect();
		return new THREE.Vector2(
			((event.clientX - r.left) / r.width) * 2 - 1,
			-((event.clientY - r.top) / r.height) * 2 + 1);
	}

	render() {
		if (this.visible) this.renderer.render(this.scene, this.camera);
	}
}

class App {
	constructor() {
		this.presets = MESH_PRESETS;
		this.layouts = LAYOUTS;
		this.state = {
			layout: '3D',        // '3D' | '2D' | 'split' | 'svg'
			editMode: 'Add',
			selected: null,      // selected patch id
			selectedEdge: null,  // edge number being edited on the selected patch: edgeKey(face, edge)
			showSkeleton: true,
			showLabels: true,
			transformMode: 'translate',
			rotation: { x: 0, y: 0, z: 0 }, // 3D object rotation, degrees
			rotateGizmo: false,
			// SVG export / 2D view settings
			scale: 100,          // mm per mesh unit
			fillFaces: true,
			pageFormat: 'A4',    // PDF pages: fit or tiled on a paper size
			pageOrientation: 'portrait',
			pageMargin: 10,      // mm, unprinted border of each sheet
			showPages: true,     // page grid in the 2D view
			...PROJECT_DEFAULTS,
			preset: '',          // example mesh loaded, '' for a file
			fileName: 'unfold',
		};

		this.views = document.getElementById('views');
		this.status = document.getElementById('status');
		this.help = document.getElementById('help');
		this.raycaster = new THREE.Raycaster();

		this.setup3D();
		this.setup2D();
		this.setupSvg();
		window.addEventListener('keydown', e => this.onKey(e));
		window.addEventListener('keyup', e => this.onKeyUp(e));
		// dropdowns and check boxes give the keyboard back to the shortcuts once used
		// (before their own handler: dat.gui doesn't update a focused dropdown)
		document.addEventListener('change', e => { if (!isTextField(e.target)) e.target.blur(); }, true);
		window.addEventListener('blur', () => { this.spaceHeld = this.shiftHeld = this.gHeld = false; this.updateGizmo3D(); });

		this.loadPreset('dodecahedron');
		this.gui = createGui(this);
		this.setLayout('3D');
		this.animate();
	}

	get show3D() { return this.state.layout === '3D' || this.state.layout === 'split'; }
	get show2D() { return this.state.layout === '2D' || this.state.layout === 'split'; }
	get showSvg() { return this.state.layout === 'svg'; }
	get selectedPatch() { return this.graph.getPatch(this.state.selected) ?? null; }

	// ---------- 3D viewport ----------

	setup3D() {
		const camera = new THREE.PerspectiveCamera(45, 1, 0.001, 1000);
		const vp = this.vp3D = new Viewport(document.getElementById('pane3d'), camera, 0xe4e4e4);
		vp.scene.add(new THREE.HemisphereLight(0xffffff, 0x666677, 0.7));
		const light = new THREE.DirectionalLight(0xffffff, 0.5);
		light.position.set(1, 1, 2);
		camera.add(light);
		vp.scene.add(camera);
		vp.onResize = (w, h) => {
			camera.aspect = w / h;
			camera.updateProjectionMatrix();
		};

		this.view3D = new View3D();
		vp.scene.add(this.view3D.root);

		// rotation gizmo for the object, registered before the orbit controls
		this.gizmo3D = new TransformControls(camera, vp.canvas);
		this.gizmo3D.setMode('rotate');
		this.gizmo3D.setSpace('world');
		this.gizmo3D.addEventListener('dragging-changed', e => {
			this.orbit3D.enabled = !e.value;
			if (!e.value) this.updateGizmo3D(); // Space may have been released during the drag
		});
		this.gizmo3D.addEventListener('objectChange', () => {
			const r = this.view3D.root.rotation;
			Object.assign(this.state.rotation, { x: r.x / DEG, y: r.y / DEG, z: r.z / DEG });
			this.axes3D.update();
			this.gui?.refresh();
		});
		vp.scene.add(this.gizmo3D);

		this.orbit3D = new TrackballControls(camera, vp.canvas);
		// axis gizmo: axes of the object (its rotation included); click an axis to look along it
		this.axes3D = new AxisGizmo(vp.pane, camera, () => this.view3D.root.quaternion, (dir, up) => this.orbit3D.align(dir, up));
		this.orbit3D.addEventListener('change', () => this.axes3D.update());

		const canvas = vp.canvas;
		let down = null;
		canvas.addEventListener('pointerdown', e => {
			down = { x: e.clientX, y: e.clientY, onGizmo: this.gizmo3D.object && this.gizmo3D.axis !== null };
		});
		canvas.addEventListener('pointerup', e => {
			if (down && e.button === 0 && !down.onGizmo && Math.hypot(e.clientX - down.x, e.clientY - down.y) < CLICK_TOLERANCE)
				this.click3D(e);
			down = null;
		});
		canvas.addEventListener('pointermove', e => {
			this.lastPointer3D = e;
			this.updateHover3D();
		});
		canvas.addEventListener('pointerleave', () => {
			this.lastPointer3D = null;
			this.view3D.setHover(null);
		});
	}

	setRotation(rotation) {
		Object.assign(this.state.rotation, rotation);
		const r = this.state.rotation;
		this.view3D.root.rotation.set(r.x * DEG, r.y * DEG, r.z * DEG);
		this.axes3D?.update();
		this.updateSvg?.();
		this.gui?.refresh();
	}

	/// gizmo always shown (sidebar checkbox)
	setRotateGizmo(on) {
		this.state.rotateGizmo = on;
		this.updateGizmo3D();
		this.gui?.refresh();
	}

	/// the gizmo shows while Space is held or when the checkbox is on; it is
	/// only hidden once a drag in progress is over
	updateGizmo3D() {
		const on = this.state.rotateGizmo || this.spaceHeld;
		if (on && !this.gizmo3D.object) this.gizmo3D.attach(this.view3D.root);
		if (!on && this.gizmo3D.object && !this.gizmo3D.dragging) this.gizmo3D.detach();
		this.updateHover3D();
	}

	/// hover highlight in the 3D view; red when a click would delete
	updateHover3D() {
		const e = this.lastPointer3D;
		if (!e || e.buttons || (this.gizmo3D.object && this.gizmo3D.axis !== null))
			return this.view3D.setHover(null);
		const pick = this.pick3D(e);
		const deleting = this.clickMode3D(this.shiftHeld) === 'Delete' && pick && this.graph.facePatch[pick.face] !== null;
		this.view3D.setHover(pick, deleting);
	}

	/// edit mode a click would use: holding Shift deletes
	clickMode3D(shift) {
		return shift ? 'Delete' : this.state.editMode;
	}

	// ---------- 2D viewport ----------

	setup2D() {
		const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100);
		camera.position.set(0, 0, 10);
		const vp = this.vp2D = new Viewport(document.getElementById('pane2d'), camera, 0xf2f2f2);
		vp.onResize = (w, h) => {
			const half = (camera.top - camera.bottom) / 2;
			camera.left = -half * w / h;
			camera.right = half * w / h;
			camera.updateProjectionMatrix();
		};

		this.view2D = new View2D();
		vp.scene.add(this.view2D.root);

		// registered before the 2D orbit controls so that gizmo drags win over panning
		this.transform = new TransformControls(camera, vp.canvas);
		this.transform.showZ = false;
		this.transform.addEventListener('dragging-changed', e => {
			this.orbit2D.enabled = !e.value;
			if (!e.value) this.updatePages(); // page numbering may have changed
		});
		this.transform.addEventListener('objectChange', () => {
			if (!this.transform.object) return;
			this.view2D.syncTransform(this.transform.object);
			this.updatePages(false); // live red outline while dragging
		});
		vp.scene.add(this.transform);

		this.orbit2D = new OrbitControls(camera, vp.canvas);
		this.orbit2D.enableRotate = false;
		this.orbit2D.screenSpacePanning = true;
		this.orbit2D.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };

		const canvas = vp.canvas;
		let down = null;
		canvas.addEventListener('pointerdown', e => {
			down = { x: e.clientX, y: e.clientY, onGizmo: this.transform.axis !== null };
		});
		canvas.addEventListener('pointerup', e => {
			if (down && e.button === 0 && !down.onGizmo && Math.hypot(e.clientX - down.x, e.clientY - down.y) < CLICK_TOLERANCE)
				this.click2D(e);
			down = null;
		});
	}

	// ---------- model ----------

	/// loads an example mesh; asks first when patches would be lost
	loadPreset(name) {
		if (MESH_PRESETS[name] && (!this.graph?.patches.length ||
			confirm(`Replace the current project with the example "${name}"? Unsaved changes are lost.`)))
			this.load(MESH_PRESETS[name], name + '.off', name);
		else this.gui?.refresh();
	}

	/// source: OFF string, or the raw content (ArrayBuffer) of a mesh file of any supported format
	load(source, name, preset = '') {
		let result;
		try {
			result = loadProject(typeof source === 'string' ? source : parseMeshFile(name, source));
		} catch (err) {
			this.message(`Could not load ${name}: ${err.message}`, true);
			return false;
		}
		this.mesh = result.mesh;
		this.graph = result.graph;
		this.state.fileName = name.replace(/\.[^.]*$/, '');
		this.state.preset = preset;
		Object.assign(this.state, PROJECT_DEFAULTS, { scale: niceScale(200 / this.mesh.size) }, // about 20 cm across
			result.settings, result.svg3d, result.pages);
		Object.assign(this.state, { selected: this.graph.patches[0]?.id ?? null, selectedEdge: null });
		this.graph.onChange(() => this.onGraphChange());
		this.view3D.setModel(this.mesh, this.graph);
		this.setRotation(result.rotation ?? { x: 0, y: 0, z: 0 });
		this.frame3D();
		if (this.show2D) this.rebuild2D(true);
		this.viewSvg.placed = false;
		if (this.showSvg) {
			// new mesh: reset the vector view's camera to the 3D view's framing
			this.copyViewpoint();
			this.updateSvg();
		}
		this.gui?.refresh();
		const issues = [];
		if (this.mesh.nonManifoldEdges) issues.push(`${this.mesh.nonManifoldEdges} non-manifold edges`);
		if (this.mesh.unsewnEdges) issues.push(`${this.mesh.unsewnEdges} edges between flipped faces`);
		this.message(`Loaded ${name}: ${this.mesh.nbFaces} faces, ${this.graph.patches.length} patches` +
			(issues.length ? ` — ${issues.join(', ')}: treated as cut edges` : '') +
			(result.warnings.length ? ` (${result.warnings.length} warnings, see console)` : ''));
		return true;
	}

	onGraphChange() {
		if (this.state.selected !== null && !this.graph.getPatch(this.state.selected))
			Object.assign(this.state, { selected: this.graph.patches.at(-1)?.id ?? null, selectedEdge: null });
		this.view3D.update();
		// keeps the 2D view live when side by side; re-frame when patches appear or disappear
		const count = this.graph.patches.length;
		if (this.show2D) this.rebuild2D(count !== this.lastPatchCount);
		this.lastPatchCount = count;
		this.updateSvg();
		this.gui?.refresh();
	}

	selectPatch(id, edge = null) {
		const hadEdge = this.state.selectedEdge !== null;
		this.state.selected = id;
		// new patches go to the group of the selected patch
		const patch = id === null ? null : this.graph.getPatch(id);
		if (patch) this.graph.activeGroup = patch.group;
		this.state.selectedEdge = id === null ? null : edge;
		this.gui?.refresh();
		if (this.show2D) {
			if (hadEdge || this.state.selectedEdge !== null) this.rebuild2D(); // edge highlight
			const group = id === null ? null : this.view2D.groups.get(id);
			group ? this.transform.attach(group) : this.transform.detach();
		}
	}

	/// moves a patch to the selected group (hold G + click), keeping that group selected
	moveToGroup(id) {
		const g = this.graph;
		const patch = id === null ? null : g.getPatch(id);
		if (!patch) return;
		const target = g.activeGroup;
		if (patch.group === target) { this.message(`${g.patchLabel(id)} is already in group ${g.groupLabel(target)}`); return; }
		const from = g.patchLabel(id);
		g.setPatchGroup(id, target);
		this.message(`${from} moved to group ${g.groupLabel(target)}: now ${g.patchLabel(id)}`);
	}

	// ----- selected patch and group (sidebar) -----

	setSelectedPatchGroup(groupId) {
		if (!this.selectedPatch) return;
		this.graph.activeGroup = groupId;
		// a move refreshes the sidebar through the graph change
		if (!this.graph.setPatchGroup(this.state.selected, groupId)) this.gui.refresh();
	}

	deletePatch() {
		if (this.selectedPatch) this.graph.removePatch(this.state.selected);
	}

	deleteAllPatches() {
		if (this.graph.patches.length && confirm('Remove all patches?')) this.graph.clear();
	}

	/// the new group becomes the group of new patches, and takes the selected patch
	newGroup() {
		const g = this.graph;
		g.activeGroup = g.createGroup(true).id;
		if (this.selectedPatch) g.setPatchGroup(this.state.selected, g.activeGroup);
		else g.notify();
	}

	deleteGroup() {
		const g = this.graph;
		const id = g.activeGroup;
		const n = g.groupPatches(id).length;
		if (g.groups.length < 2) { this.message('The last group cannot be deleted', true); return; }
		if (n && !confirm(`Delete group ${g.groupLabel(id)}? Its ${n} patch(es) move to another group.`)) return;
		g.removeGroup(id);
	}

	// ----- labels -----

	/// sets a label setting of the selected patch (see defaultLabels)
	setPatchLabel(field, value) {
		const patch = this.selectedPatch;
		if (!patch) return;
		patch.labels[field] = value;
		this.updatePatchLabels(patch.id, !['anchor', 'dx', 'dy'].includes(field));
	}

	resetPatchLabels() {
		const patch = this.selectedPatch;
		if (!patch) return;
		patch.labels = defaultLabels();
		patch.edgeLabels = {};
		this.updatePatchLabels(patch.id, true);
		this.gui.refresh();
	}

	/// copies the label settings of the selected patch to every patch
	copyLabelsToAll() {
		const patch = this.selectedPatch;
		if (!patch) return;
		this.graph.patches.forEach(p => { p.labels = { ...patch.labels }; });
		this.updatePatchLabels(patch.id, true);
	}

	/// the selected edge number follows the patch settings again
	resetEdgeLabel() {
		const patch = this.selectedPatch;
		if (!patch || !this.state.selectedEdge) return;
		delete patch.edgeLabels[this.state.selectedEdge];
		if (this.show2D) this.rebuild2D();
		this.gui.refresh();
	}

	/// selects the edge number edgeKey(face, edge) of the selected patch (null: none)
	selectEdge(key) {
		this.selectPatch(this.state.selected, key);
	}

	/// sets a per-edge label override of the selected edge (value null: inherit the patch setting)
	setEdgeLabel(field, value) {
		const patch = this.graph.getPatch(this.state.selected);
		const key = this.state.selectedEdge;
		if (!patch || !key) return;
		const o = patch.edgeLabels[key] ??= { size: null, along: null, away: null };
		o[field] = value;
		if (o.size === null && o.along === null && o.away === null) delete patch.edgeLabels[key];
		if (this.show2D) this.rebuild2D();
		this.gui?.refresh();
	}

	setPatchColor(id, color) {
		const patch = this.graph.getPatch(id);
		if (!patch) return;
		patch.color = color;
		this.view3D.update();
		if (this.show2D) this.rebuild2D();
		this.updateSvg();
	}

	randomPatchColor() {
		this.setPatchColor(this.state.selected, PatchGraph.randomColor());
		this.gui.refresh();
	}

	// ---------- views ----------

	setSkeletonVisible(on) {
		this.view3D.showSkeleton = on;
		this.view3D.updateSkeleton();
	}

	/// called when the scale, the flap height or the default label size change
	updatePrintSettings() {
		if (this.show2D) this.rebuild2D();
		this.gui.refresh();
	}

	// ----- 3D (SVG) view -----

	setupSvg() {
		const pane = document.getElementById('panesvg');
		this.viewSvg = new ViewSvg3D(pane, () => {
			const s = this.state;
			this.view3D.root.updateMatrixWorld(true);
			return {
				graph: this.graph,
				matrix: this.view3D.content.matrixWorld, // mesh space -> world, with the object rotation
				options: { shading: s.svgShading, edges: s.svgEdges, explode: s.svgExplode * this.mesh.size, groupExplode: s.svgGroupExplode * this.mesh.size, showRest: s.svgShowRest, wholeMesh: s.svgWholeMesh, labels: s.svgLabels, labelSize: s.svgLabelSize },
			};
		});
		// click: explode / attach a patch; Ctrl+click: hide it; with Shift: the same for its group
		let down = null;
		pane.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
		pane.addEventListener('pointerup', e => {
			if (!down || e.button !== 0 || Math.hypot(e.clientX - down.x, e.clientY - down.y) >= CLICK_TOLERANCE) return;
			down = null;
			const patch = this.graph.getPatch(this.viewSvg.pickPatch(e));
			if (!patch) return;
			if (this.gHeld) return this.moveToGroup(patch.id);
			const target = e.shiftKey ? this.graph.getGroup(patch.group) : patch;
			if (e.ctrlKey || e.metaKey) target.hidden = true;
			else target.exploded = !target.exploded;
			this.updateSvg();
		});
	}

	/// redraws the 3D (SVG) view and its patch list
	updateSvg() {
		if (!this.showSvg) return;
		this.viewSvg.updateList(this.graph, () => this.updateSvg());
		this.viewSvg.requestRender();
	}

	/// SVG file of the 3D (SVG) view, at the size of the pane
	exportSvg3D() {
		if (!this.graph.patches.length && !this.state.svgWholeMesh) {
			this.message('Nothing to export: create a patch first', true);
			return;
		}
		// not opened yet for this mesh: seen from the 3D view's viewpoint
		if (!this.viewSvg.placed) this.copyViewpoint();
		const pane = this.viewSvg.pane;
		const w = pane.clientWidth || 1200, h = pane.clientHeight || 900;
		const svg = '<?xml version="1.0" encoding="UTF-8"?>\n' + this.viewSvg.markup(w, h, { background: '#ffffff' });
		this.download(svg, this.state.fileName + '-3d.svg', 'image/svg+xml');
	}

	/// the 3D (SVG) view takes the viewpoint of the 3D view
	copyViewpoint() {
		this.viewSvg.copyView(this.vp3D.camera, this.orbit3D.target);
	}

	/// called when the label settings of a patch change
	updatePatchLabels(id, sizeChanged) {
		if (!this.show2D) return;
		if (sizeChanged) this.rebuild2D();
		else {
			this.view2D.updatePatchLabel(id);
			this.updatePages();
		}
	}

	viewOptions() {
		const s = this.state;
		return { flapHeight: s.flapHeight / s.scale, fontSize: s.fontSize, scale: s.scale };
	}

	/// layout: '3D', '2D' or 'split' (side by side)
	setLayout(layout) {
		// compare with the layout on screen, not state.layout: the sidebar has already written the new value there
		const prev = this.layoutShown;
		const was2D = prev === '2D' || prev === 'split', wasSvg = prev === 'svg';
		this.state.layout = this.layoutShown = layout;
		this.views.classList.toggle('split', layout === 'split');
		this.vp3D.pane.classList.toggle('hidden', !this.show3D);
		this.vp2D.pane.classList.toggle('hidden', !this.show2D);
		this.viewSvg.pane.classList.toggle('hidden', !this.showSvg);
		// the vector view starts from the viewpoint of the 3D view
		if (this.showSvg && !wasSvg) this.copyViewpoint();
		this.updateSvg();
		this.vp3D.resize();
		this.vp2D.resize();
		this.view3D.setHover(null);

		if (this.show2D && !was2D) this.rebuild2D(true);
		else if (this.show2D) this.frame2D();
		if (!this.show2D) {
			this.transform.detach();
			this.view2D.clear();
		}
		this.updateHelp();
		this.gui?.refresh();
	}

	updateHelp() {
		const lines = [];
		if (this.show3D) lines.push(HELP[this.state.editMode], HELP.keys3D);
		if (this.show2D) lines.push(HELP['2D']);
		if (this.showSvg) lines.push(HELP.svg);
		this.help.textContent = lines.join('\n');
	}

	rebuild2D(frame = false) {
		this.transform.detach();
		const { selected, selectedEdge } = this.state;
		this.view2D.selectedEdge = selectedEdge && selected !== null ? { patchId: selected, key: selectedEdge } : null;
		this.view2D.rebuild(this.graph, this.viewOptions());
		this.view2D.setLabelsVisible(this.state.showLabels);
		const group = this.view2D.groups.get(this.state.selected);
		if (group) this.transform.attach(group);
		this.updatePages();
		if (frame) this.frame2D();
	}

	autoArrange() {
		const layouts = unfoldAll(this.graph, this.viewOptions().flapHeight);
		autoArrange(this.graph, layouts, true);
		this.rebuild2D(true);
	}

	// ---------- page grid ----------

	/// print boxes of the patches and the set of patches spanning several pages
	pageCheck() {
		const s = this.state;
		const spec = pageSpec(s);
		let layouts = this.view2D.layouts;
		if (!this.show2D || !layouts) {
			const list = unfoldAll(this.graph, this.viewOptions().flapHeight);
			autoArrange(this.graph, list);
			layouts = new Map(list.map(l => [l.id, l]));
		}
		const boxes = new Map();
		layouts.forEach((layout, id) => {
			const patch = this.graph.getPatch(id);
			if (patch) boxes.set(id, patchPrintBox(layout, patch, s.scale, s.fontSize, this.graph.patchLabel(id)));
		});
		const crossing = new Set();
		if (spec) boxes.forEach((box, id) => { if (crossesPages(box, spec)) crossing.add(id); });
		return { spec, boxes, crossing };
	}

	/// redraws the page grid and the red outline of patches spanning several pages
	updatePages(grid = true) {
		if (!this.show2D) return;
		const { spec, boxes, crossing } = this.pageCheck();
		const show = this.state.showPages && spec;
		if (grid) this.view2D.setPageGrid(show ? spec : null, this.state.scale, [...boxes.values()]);
		this.view2D.setCrossing(show ? crossing : new Set());
	}

	arrangeOnPages() {
		const s = this.state;
		const spec = pageSpec(s);
		if (!spec) {
			this.message('Choose a paper size (PDF pages) first', true);
			return;
		}
		const layouts = unfoldAll(this.graph, this.viewOptions().flapHeight);
		autoArrange(this.graph, layouts); // gives a transform to patches that have none
		const oversize = arrangeOnPages(this.graph, layouts, spec, s.scale, s.fontSize);
		if (this.show2D) this.rebuild2D(true);
		if (oversize.length)
			this.message(`${oversize.map(id => this.graph.patchLabel(id)).join(', ')} ` +
				`${oversize.length > 1 ? 'are' : 'is'} bigger than a ${spec.format} page: reduce the scale, split the patch or use a bigger paper`, true);
		else
			this.message(`Arranged ${layouts.length} patches on ${spec.format} pages`);
	}

	frame() {
		if (this.show3D) this.frame3D();
		if (this.show2D) this.frame2D();
		if (this.showSvg) {
			// same framing as the 3D view, applied to the vector view's camera
			const center = this.view3D.root.position.clone();
			const dist = this.mesh.size * 1.4;
			const camera = this.viewSvg.camera;
			camera.up.set(0, 1, 0);
			camera.position.copy(center).add(new THREE.Vector3(0, 0, dist));
			camera.near = dist * 0.01;
			camera.far = dist * 100;
			this.viewSvg.controls.target.copy(center);
			this.viewSvg.controls.update();
		}
	}

	frame3D() {
		const camera = this.vp3D.camera;
		const center = this.view3D.root.position.clone();
		const dist = this.mesh.size * 1.4;
		this.orbit3D.target.copy(center);
		camera.position.copy(center).add(new THREE.Vector3(0, 0, dist));
		camera.up.set(0, 1, 0);
		camera.near = dist * 0.01;
		camera.far = dist * 100;
		camera.updateProjectionMatrix();
		this.orbit3D.update();
	}

	frame2D() {
		const camera = this.vp2D.camera;
		const box = this.view2D.bounds();
		if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, 0), new THREE.Vector3(1, 1, 0));
		const center = box.getCenter(new THREE.Vector3());
		const size = box.getSize(new THREE.Vector3());
		const w = this.vp2D.width || window.innerWidth, h = this.vp2D.height || window.innerHeight;
		const aspect = w / h;
		// keep the content out of the part of the pane covered by the sidebar
		const rect = this.vp2D.pane.getBoundingClientRect();
		const guiLeft = window.innerWidth - (this.gui?.domElement.offsetWidth ?? 0);
		const sidebar = THREE.MathUtils.clamp(rect.right - guiLeft, 0, w * 0.5);
		const freeAspect = (w - sidebar) / h;
		const half = Math.max(size.y, size.x / freeAspect) * 0.6;
		const shift = (sidebar / w) * half * aspect; // world units
		Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half, zoom: 1 });
		camera.position.set(center.x + shift, center.y, 10);
		this.orbit2D.target.set(center.x + shift, center.y, 0);
		camera.updateProjectionMatrix();
		this.orbit2D.update();
	}

	// ---------- interaction ----------

	onKey(e) {
		if (isTextField(e.target)) return;
		const key = e.key.toLowerCase();
		// a dropdown still focused (closed without a change) must not react to the shortcut letters
		if (e.target.tagName === 'SELECT' && key.length === 1 && !e.ctrlKey && !e.metaKey) {
			e.preventDefault();
			e.target.blur();
		}
		if (key === 'g') this.gHeld = true;
		if (key === 'shift') {
			this.shiftHeld = true;
			this.updateHover3D();
		}
		if (key === ' ' && this.show3D) {
			e.preventDefault();
			if (!this.spaceHeld) {
				this.spaceHeld = true;
				this.updateGizmo3D();
			}
		}
		if (this.show2D) {
			if (key === 't') this.setTransformMode('translate');
			if (key === 'r') this.setTransformMode('rotate');
			if (key === 'escape') this.selectPatch(null);
		}
		if (this.show3D) {
			if (key === 'a') this.setEditMode('Add');
			if (key === 'd') this.setEditMode('Delete');
			if (key === 's') this.setEditMode('Select');
		}
		if (key === 'tab') {
			e.preventDefault();
			const order = Object.values(LAYOUTS);
			this.setLayout(order[(order.indexOf(this.state.layout) + 1) % order.length]);
		}
	}

	onKeyUp(e) {
		const key = e.key.toLowerCase();
		if (key === 'g') this.gHeld = false;
		if (key === 'shift') {
			this.shiftHeld = false;
			this.updateHover3D();
		}
		if (key === ' ') {
			this.spaceHeld = false;
			this.updateGizmo3D();
		}
	}

	setEditMode(mode) {
		this.state.editMode = mode;
		this.updateHelp();
		this.gui?.refresh();
	}

	setTransformMode(mode) {
		this.state.transformMode = mode;
		this.transform.setMode(mode);
		// in 2D only translations in the plane and rotations around z make sense
		this.transform.showX = this.transform.showY = mode === 'translate';
		this.transform.showZ = mode === 'rotate';
		this.gui?.refresh();
	}

	pick3D(event) {
		this.raycaster.setFromCamera(this.vp3D.ndc(event), this.vp3D.camera);
		return this.view3D.pick(this.raycaster);
	}

	click3D(event) {
		const pick = this.pick3D(event);
		if (!pick) return;
		const g = this.graph;
		const patchOf = f => (f >= 0 ? g.facePatch[f] : null);
		if (this.gHeld) return this.moveToGroup(patchOf(pick.face));

		switch (this.clickMode3D(event.shiftKey)) {
			case 'Add': {
				if (pick.edge >= 0) {
					const [f0, f1] = this.mesh.edgeFaces(pick.edge);
					const [p0, p1] = [patchOf(f0), patchOf(f1)];
					if (p0 !== null && p1 === null && f1 >= 0) {
						g.addNode(f0, f1, pick.edge);
						this.selectPatch(p0);
						return;
					}
					if (p1 !== null && p0 === null && f0 >= 0) {
						g.addNode(f1, f0, pick.edge);
						this.selectPatch(p1);
						return;
					}
					if (p0 !== null && p1 !== null) {
						this.message('Both faces of this edge already belong to a patch');
						return;
					}
				}
				const id = patchOf(pick.face);
				if (id === null) {
					const patch = g.createPatch(pick.face);
					this.selectPatch(patch.id);
				} else {
					this.selectPatch(id);
				}
				break;
			}
			case 'Delete': {
				let face = pick.face;
				if (pick.edge >= 0 && g.isTreeEdge(pick.edge)) {
					const [f0, f1] = this.mesh.edgeFaces(pick.edge);
					face = g.faceHinge[f0] === pick.edge && g.faceParent[f0] === f1 ? f0 : f1;
				}
				if (patchOf(face) !== null) g.removeNode(face);
				break;
			}
			case 'Select':
				this.selectPatch(patchOf(pick.face));
				break;
		}
		this.lastPointer3D = event;
		this.updateHover3D();
	}

	click2D(event) {
		this.raycaster.setFromCamera(this.vp2D.ndc(event), this.vp2D.camera);
		if (this.gHeld) return this.moveToGroup(this.view2D.pickPatch(this.raycaster));
		if (event.altKey) {
			// select an edge number, to place it individually
			const point = new THREE.Vector3();
			this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), point);
			const hit = this.view2D.pickCutSide(point);
			if (hit?.cut.number) this.selectPatch(hit.patchId, edgeKey(hit.cut.f, hit.cut.e));
			else this.selectEdge(null);
			return;
		}
		if (event.shiftKey) {
			const point = new THREE.Vector3();
			this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), point);
			const e = this.view2D.pickCut(point);
			if (e >= 0) {
				if (this.mesh.edgeFaces(e).some(f => this.graph.facePatch[f] === null)) {
					this.message('The other side of this edge is not in a patch yet: the flap stays here');
					return;
				}
				const flip = this.graph.flapFlip;
				flip.has(e) ? flip.delete(e) : flip.add(e);
				this.rebuild2D();
			}
			return;
		}
		this.selectPatch(this.view2D.pickPatch(this.raycaster));
	}

	// ---------- files ----------

	download(content, name, type) {
		const url = URL.createObjectURL(new Blob([content], { type }));
		const a = document.createElement('a');
		a.href = url;
		a.download = name;
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	saveProject() {
		this.download(saveProject(this.graph, this.state), this.state.fileName + '.off', 'text/plain');
	}

	exportSvg() {
		if (!this.graph.patches.length) {
			this.message('Nothing to export: create a patch first', true);
			return;
		}
		const s = this.state;
		const svg = exportSvg(this.graph, this.printOptions());
		this.download(svg, s.fileName + '.svg', 'image/svg+xml');
		if (this.show2D) this.rebuild2D(); // new patches may have been auto-arranged
	}

	exportPdf() {
		if (!this.graph.patches.length) {
			this.message('Nothing to export: create a patch first', true);
			return;
		}
		const s = this.state;
		const spec = pageSpec(s);
		const { pdf, pages } = exportPdf(this.graph, this.printOptions(), spec);
		this.download(pdf, s.fileName + '.pdf', 'application/pdf');
		if (this.show2D) this.rebuild2D();
		const crossing = spec ? [...this.pageCheck().crossing].map(id => this.graph.patchLabel(id)) : [];
		this.message(`Exported ${s.fileName}.pdf (${pages} page${pages > 1 ? 's' : ''})` +
			(crossing.length ? ` — ${crossing.join(', ')} span${crossing.length > 1 ? '' : 's'} several pages` : ''), crossing.length > 0);
	}

	printOptions() {
		const s = this.state;
		return { scale: s.scale, flapHeight: s.flapHeight, fontSize: s.fontSize, fillFaces: s.fillFaces };
	}

	openFile() {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = MESH_EXTENSIONS.join(',');
		input.onchange = () => {
			const file = input.files[0];
			if (!file) return;
			file.arrayBuffer().then(buffer => this.load(buffer, file.name));
		};
		input.click();
	}

	message(text, isError = false) {
		this.status.textContent = text;
		this.status.classList.toggle('error', isError);
		clearTimeout(this.messageTimeout);
		this.messageTimeout = setTimeout(() => { this.status.textContent = ''; }, 5000);
	}

	animate() {
		requestAnimationFrame(() => this.animate());
		this.vp3D.render();
		this.vp2D.render();
	}
}

window.app = new App();
