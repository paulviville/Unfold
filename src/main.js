import * as THREE from '../CMapJS/Libs/three.module.js';
import { OrbitControls } from '../CMapJS/Libs/OrbitsControls.js';
import { TransformControls } from '../CMapJS/Libs/TransformControls.js';

import * as presets from './meshes.js';
import { loadProject, saveProject } from './fileFormat.js';
import { exportSvg } from './svgExport.js';
import { exportPdf } from './pdfExport.js';
import { parseMeshFile, MESH_EXTENSIONS } from './meshFormats.js';
import { PatchGraph, defaultLabels, WHITE } from './patchGraph.js';
import { autoArrange, unfoldAll, mirrorPlacement, edgeKey } from './unfold.js';
import { pageSpec, cellRange, patchPrintBox, crossesPages, arrangeOnPages } from './pageGrid.js';
import { View3D } from './view3d.js';
import { View2D } from './view2d.js';
import { ViewSvg3D } from './viewSvg3d.js';
import { recordView } from './booklet.js';
import { ViewBooklet } from './viewBooklet.js';
import { exportPrintPdf, exportScreenPdf, exportPagePdf } from './bookletPdf.js';
import { Cover, coverSvg } from './cover.js';
import { TrackballControls } from './trackball.js';
import { AxisGizmo } from './axisGizmo.js';
import { createGui } from './gui.js';
import { Help } from './help.js';

const MESH_PRESETS = Object.fromEntries(
	Object.entries(presets).map(([name, off]) => [name.replace(/_off$/, ''), off]));

/// rounds to 1, 2 or 5 times a power of ten
function niceScale(x) {
	const p = 10 ** Math.floor(Math.log10(x));
	const m = x / p;
	return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

const CLICK_TOLERANCE = 5; // px
/// fields where the keys are typed, not shortcuts
const isTextField = el => el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && ['text', 'number', 'search'].includes(el.type));
const DEG = Math.PI / 180;

/// settings of the edge numbers: name for a single edge -> name for the whole patch (see defaultLabels)
const EDGE_SETTINGS = { size: 'edgeSize', along: 'edgeAlong', away: 'edgeAway' };

/// views, in the order of the tabs and of the Tab key: state.view -> name of the tab
const VIEWS = { '3D': '3D', paint: 'Colouring', '2D': '2D', svg: '3D (SVG)', booklet: 'Booklet', cover: 'Cover page' };

/**
 * What changing a setting of the state redraws (see App.set):
 * print: the 2D view; pages: its page grid; svg: the 3D (SVG) view.
 */
const SETTING_EFFECTS = {
	scale: 'print', flapHeight: 'print', fontSize: 'print', fill: 'print', bleed: null, duplexFlip: null,
	pageFormat: 'pages', pageOrientation: 'pages', pageMargin: 'pages', showPages: 'pages',
	svgShading: 'svg', svgEdges: 'svg', svgExplode: 'svg', svgGroupExplode: 'svg',
	svgShowRest: 'svg', svgWholeMesh: 'svg', svgLabels: 'svg', svgLabelSize: 'svg',
	showSkeleton: 'skeleton', showLabels: 'labels', rotateGizmo: 'gizmo', editMode: 'help', transformMode: null,
};

/// calls handler(event) on left clicks, not on drags; ignore(): pointer taken by something else (a gizmo)
function onClick(element, handler, ignore = () => false) {
	let down = null;
	element.addEventListener('pointerdown', e => { down = ignore() ? null : { x: e.clientX, y: e.clientY }; });
	element.addEventListener('pointerup', e => {
		const start = down;
		down = null;
		if (start && e.button === 0 && Math.hypot(e.clientX - start.x, e.clientY - start.y) < CLICK_TOLERANCE) handler(e);
	});
}

/// settings saved with a project, reset when another mesh is loaded (the paper, a printer setting, is kept)
const PROJECT_DEFAULTS = {
	flapHeight: 6,       // mm
	fontSize: 3.5,       // mm
	side: 'outside',     // side of the patches drawn in 2D: outside | inside (mirrored)
	fill: 'colouring',   // faces of the 2D SVG / PDF: colouring (printed colours of the patches) | white
	bleed: 2,            // mm, expansion of the colours printed on the back (seen from the inside)
	duplexFlip: 'long',  // edge on which the printer turns the sheets: long | short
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

/// settings recorded with a saved 3D (SVG) view: name in the view -> name in the state
const VIEW_SETTINGS = {
	shading: 'svgShading', edges: 'svgEdges', explode: 'svgExplode', groupExplode: 'svgGroupExplode',
	showRest: 'svgShowRest', wholeMesh: 'svgWholeMesh', labels: 'svgLabels', labelSize: 'svgLabelSize',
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
		this.views = VIEWS;
		this.state = {
			view: '3D',          // see VIEWS
			split: false,        // side by side: the view with its companion (see companion)
			pagesView: 'booklet', // booklet | cover: the one beside the 3D (SVG) view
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
			pageFormat: 'A4',    // PDF pages: fit or tiled on a paper size
			pageOrientation: 'portrait',
			pageMargin: 10,      // mm, unprinted border of each sheet
			showPages: true,     // page grid in the 2D view
			...PROJECT_DEFAULTS,
			preset: '',          // example mesh loaded, '' for a file
			fileName: 'unfold',
		};

		this.shown = new Set(['3D']); // views on screen, see setView
		this.panes = document.getElementById('views');
		this.status = document.getElementById('status');
		this.help = new Help();
		this.raycaster = new THREE.Raycaster();

		this.setup3D();
		this.setup2D();
		this.setupSvg();
		this.setupBooklet();
		this.setupCover();
		window.addEventListener('keydown', e => this.onKey(e));
		window.addEventListener('keyup', e => this.onKeyUp(e));
		window.addEventListener('blur', () => { this.spaceHeld = this.shiftHeld = this.gHeld = false; this.updateGizmo3D(); });

		this.loadPreset('dodecahedron');
		this.gui = createGui(this);
		this.setView('3D');
		this.animate();
	}

	get show3D() { return this.shown.has('3D'); }
	get showPaint() { return this.shown.has('paint'); }
	/// the 3D viewport: editing or colouring
	get show3DPane() { return this.show3D || this.showPaint; }
	get show2D() { return this.shown.has('2D'); }
	get showSvg() { return this.shown.has('svg'); }
	get showBooklet() { return this.shown.has('booklet'); }
	get showCover() { return this.shown.has('cover'); }
	get selectedPatch() { return this.graph.getPatch(this.state.selected) ?? null; }

	/// the sidebar and the tabs are brought up to date once the current event is handled
	changed() {
		if (this.refreshing || !this.gui) return;
		this.refreshing = true;
		queueMicrotask(() => {
			this.refreshing = false;
			this.gui.refresh();
		});
	}

	/**
	 * Sets a setting of the state, and redraws what it changes (see SETTING_EFFECTS);
	 * side: see setSide.
	 */
	set(key, value) {
		if (key === 'side') return this.setSide(value);
		if (!(key in SETTING_EFFECTS)) throw new Error(`Unknown setting ${key}`);
		if (this.state[key] === value) return;
		this.state[key] = value;
		switch (SETTING_EFFECTS[key]) {
			case 'print': if (this.show2D) this.rebuild2D(); break;
			case 'pages': this.updatePages(); break;
			case 'svg': this.updateSvg(); break;
			case 'skeleton': this.view3D.showSkeleton = value; this.view3D.updateSkeleton(); break;
			case 'labels': this.view2D.setLabelsVisible(value); break;
			case 'gizmo': this.updateGizmo3D(); break;
			case 'help': this.updateHelp(); break;
		}
		this.changed();
	}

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
			this.changed();
		});
		vp.scene.add(this.gizmo3D);

		this.orbit3D = new TrackballControls(camera, vp.canvas);
		// axis gizmo: axes of the object (its rotation included); click an axis to look along it
		this.axes3D = new AxisGizmo(vp.pane, camera, () => this.view3D.root.quaternion, (dir, up) => this.orbit3D.align(dir, up));
		this.orbit3D.addEventListener('change', () => this.axes3D.update());

		const canvas = vp.canvas;
		onClick(canvas, e => this.click3D(e), () => this.gizmo3D.object && this.gizmo3D.axis !== null);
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
		this.changed();
	}

	/// the gizmo shows while Space is held or when rotateGizmo is on; it is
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
		// colouring: whole faces only
		if (this.showPaint) return this.view3D.setHover(pick && { ...pick, edge: -1 });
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

		// registered before the 2D orbit controls so that dragging patches wins over panning
		this.setupDrag2D();

		this.orbit2D = new OrbitControls(camera, vp.canvas);
		this.orbit2D.enableRotate = false;
		this.orbit2D.screenSpacePanning = true;
		this.orbit2D.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };

		onClick(vp.canvas, e => this.click2D(e));
	}

	/// point of the z=0 plane under a pointer event, 2D view
	point2D(event) {
		this.raycaster.setFromCamera(this.vp2D.ndc(event), this.vp2D.camera);
		return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
	}

	/**
	 * Dragging patches in the 2D view: a patch drags all the selected ones
	 * (moved or turned around their center, see transformMode); Ctrl + click
	 * adds a patch to the selection or removes it; Shift + drag selects the
	 * patches in a rectangle. Elsewhere the orbit controls pan.
	 */
	setupDrag2D() {
		const canvas = this.vp2D.canvas;
		const band = document.createElement('div');
		band.className = 'band';
		band.hidden = true;
		this.vp2D.pane.append(band);
		let drag = null; // {mode: 'translate' | 'rotate' | 'band', id, x, y, at (world), ids, starts, center, only, before, moved}

		canvas.addEventListener('pointerdown', e => {
			if (drag || e.button !== 0 || this.gHeld || e.altKey) return;
			const at = this.point2D(e);
			const base = { id: e.pointerId, x: e.clientX, y: e.clientY, at, moved: false };
			if (e.shiftKey) {
				// the click itself (no move) still flips a flap, see click2D
				this.orbit2D.enabled = false;
				drag = { ...base, mode: 'band', before: [...this.selection] };
			} else {
				this.raycaster.setFromCamera(this.vp2D.ndc(e), this.vp2D.camera);
				const id = this.view2D.pickPatch(this.raycaster);
				if (id === null) return; // pan, or a click on the background (deselects)
				e.stopImmediatePropagation(); // no panning, no click
				let only = null; // patch selected alone by a click, when several are
				if (e.ctrlKey || e.metaKey) {
					this.toggleSelected(id);
					if (!this.selection.has(id)) return;
				} else if (!this.selection.has(id)) this.selectPatch(id);
				else if (this.selection.size > 1) only = id;
				const ids = [...this.selection].filter(i => this.view2D.groups.has(i));
				drag = {
					...base, mode: this.state.transformMode, ids, only,
					starts: ids.map(i => {
						const g = this.view2D.groups.get(i);
						return { x: g.position.x, y: g.position.y, angle: g.rotation.z };
					}),
					center: this.view2D.center(ids),
				};
			}
			try { canvas.setPointerCapture(e.pointerId); } catch { /* the pointer is already up */ }
		});

		canvas.addEventListener('pointermove', e => {
			if (!drag) {
				// a patch under the pointer can be dragged
				if (e.buttons || !this.show2D) return;
				this.raycaster.setFromCamera(this.vp2D.ndc(e), this.vp2D.camera);
				canvas.style.cursor = this.view2D.pickPatch(this.raycaster) !== null ? (this.state.transformMode === 'rotate' ? 'alias' : 'move') : '';
				return;
			}
			if (e.pointerId !== drag.id) return;
			if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < CLICK_TOLERANCE) return;
			drag.moved = true;
			const p = this.point2D(e);
			if (!p) return;
			if (drag.mode === 'band') {
				const r = canvas.getBoundingClientRect();
				Object.assign(band.style, {
					left: Math.min(drag.x, e.clientX) - r.left + 'px', top: Math.min(drag.y, e.clientY) - r.top + 'px',
					width: Math.abs(e.clientX - drag.x) + 'px', height: Math.abs(e.clientY - drag.y) + 'px',
				});
				band.hidden = false;
				const inside = this.view2D.patchesInRect(drag.at.x, drag.at.y, p.x, p.y);
				const ids = [...new Set([...drag.before, ...inside])];
				this.setSelection(ids, this.selection.has(this.state.selected) ? this.state.selected : ids.at(-1) ?? null);
				return;
			}
			// the project may have been replaced, or a patch deleted, during the drag
			if (drag.ids.some(id => !this.view2D.groups.has(id))) { drag = null; return; }
			const { center: c, at } = drag;
			let angle = 0;
			if (drag.mode === 'rotate') {
				angle = Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(at.y - c.y, at.x - c.x);
				if (e.shiftKey) angle = Math.round(angle / (15 * DEG)) * 15 * DEG; // steps of 15°
			}
			const cos = Math.cos(angle), sin = Math.sin(angle);
			drag.ids.forEach((id, i) => {
				const group = this.view2D.groups.get(id), s = drag.starts[i];
				if (drag.mode === 'rotate') {
					const dx = s.x - c.x, dy = s.y - c.y;
					group.position.set(c.x + dx * cos - dy * sin, c.y + dx * sin + dy * cos, 0);
					group.rotation.z = s.angle + angle;
				} else group.position.set(s.x + p.x - at.x, s.y + p.y - at.y, 0);
				this.view2D.syncTransform(group);
			});
			this.updatePages(false); // live red outline while dragging
		});

		const end = e => {
			if (!drag || e.pointerId !== drag.id) return;
			const { mode, moved, only } = drag;
			drag = null;
			if (mode === 'band') {
				band.hidden = true;
				this.orbit2D.enabled = true;
			} else if (moved) this.updatePages(); // page numbering may have changed
			else if (only !== null && e.type === 'pointerup') this.selectPatch(only);
		};
		canvas.addEventListener('pointerup', end);
		canvas.addEventListener('pointercancel', end);
	}

	// ---------- model ----------

	/// loads an example mesh; asks first when patches or saved pictures would be lost
	loadPreset(name) {
		if (MESH_PRESETS[name] && (!(this.graph?.patches.length || this.booklet?.pictures.some(p => p.view) || this.cover?.pictures.length) ||
			confirm(`Replace the current project with the example "${name}"? Unsaved changes are lost.`)))
			this.load(MESH_PRESETS[name], name + '.off', name);
		else this.changed();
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
			result.settings, result.svg3d, result.pages, result.print);
		Object.assign(this.state, { selected: this.graph.patches[0]?.id ?? null, selectedEdge: null });
		this.selection = new Set(this.state.selected === null ? [] : [this.state.selected]);
		this.booklet = Object.assign(result.booklet, { defaultTitle: this.state.fileName });
		this.cover = Object.assign(result.cover ?? new Cover(), { defaultTitle: this.state.fileName });
		for (const view of [this.viewBooklet, this.viewCover]) {
			view.select();
			view.framed = true;
		}
		this.graph.onChange(() => this.onGraphChange());
		this.view3D.setModel(this.mesh, this.graph);
		this.view3D.setSelection(this.selection);
		this.setRotation(result.rotation ?? { x: 0, y: 0, z: 0 });
		this.frame3D();
		if (this.show2D) this.rebuild2D(true);
		this.viewSvg.placed = false;
		if (this.showSvg) {
			// new mesh: reset the vector view's camera to the 3D view's framing
			this.copyViewpoint();
			this.updateSvg();
		}
		this.viewBooklet.update();
		this.viewCover.update();
		this.changed();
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
		// deleted patches leave the selection; a new patch may have become the selected one
		this.selection = new Set([...this.selection].filter(id => this.graph.getPatch(id)));
		if (this.state.selected !== null && !this.selection.has(this.state.selected))
			this.selection = new Set([this.state.selected]);
		this.view3D.setSelection(this.selection);
		this.view3D.update();
		// keeps the 2D view live when side by side; re-frame when patches appear or disappear
		const count = this.graph.patches.length;
		if (this.show2D) this.rebuild2D(count !== this.lastPatchCount);
		this.lastPatchCount = count;
		this.updateSvg();
		this.viewBooklet.update();
		this.viewCover.update();
		this.changed();
	}

	/// selects one patch (null: none), and optionally one of its edge numbers
	selectPatch(id, edge = null) {
		this.setSelection(id === null ? [] : [id], id, edge);
	}

	/**
	 * Selects several patches (moved together in 2D, outlined in green in 3D).
	 * @param primary the one the sidebar shows and edits
	 */
	setSelection(ids, primary = ids.at(-1) ?? null, edge = null) {
		const hadEdge = this.state.selectedEdge !== null;
		this.selection = new Set(ids.filter(id => this.graph.getPatch(id)));
		if (primary !== null && !this.selection.has(primary)) primary = null;
		this.state.selected = primary;
		// new patches go to the group of the selected patch
		const patch = primary === null ? null : this.graph.getPatch(primary);
		if (patch) this.graph.activeGroup = patch.group;
		this.state.selectedEdge = primary === null ? null : edge;
		this.changed();
		this.view3D.setSelection(this.selection);
		if (this.show2D) {
			if (hadEdge || this.state.selectedEdge !== null) this.rebuild2D(); // edge highlight
			else this.view2D.setSelection(this.selection);
		}
	}

	/// adds a patch to the selection, or removes it (Ctrl + click)
	toggleSelected(id) {
		if (id === null) return;
		const ids = this.selection.has(id) ? [...this.selection].filter(i => i !== id) : [...this.selection, id];
		this.setSelection(ids, ids.includes(id) ? id : ids.at(-1) ?? null);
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

	/// the group new patches go to
	setActiveGroup(groupId) {
		this.graph.activeGroup = groupId;
		this.changed();
	}

	setSelectedPatchGroup(groupId) {
		if (!this.selectedPatch) return;
		this.graph.activeGroup = groupId;
		// a move refreshes the sidebar through the graph change
		if (!this.graph.setPatchGroup(this.state.selected, groupId)) this.changed();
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

	renameGroup(id, name) {
		if (!this.graph.renameGroup(id, name)) this.message(`Another group is already named ${name.trim()}`, true);
		this.changed();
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

	/// sets the patchSize, anchor, dx or dy of the number of the selected patch (see defaultLabels)
	setPatchLabel(field, value) {
		const patch = this.selectedPatch;
		if (!patch) return;
		patch.labels[field] = value;
		this.updatePatchLabels(patch.id, field === 'patchSize');
	}

	resetPatchLabels() {
		const patch = this.selectedPatch;
		if (!patch) return;
		patch.labels = defaultLabels();
		patch.edgeLabels = {};
		this.updatePatchLabels(patch.id, true);
		this.changed();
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
		this.updatePatchLabels(patch.id, true);
		this.changed();
	}

	/// selects the edge number edgeKey(face, edge) of the selected patch (null: none)
	selectEdge(key) {
		this.selectPatch(this.state.selected, key);
	}

	/**
	 * Sets the size, along or away of edge numbers of the selected patch.
	 * @param key edgeKey(face, edge) of a single one, null: all those without a setting of their own
	 */
	setEdgeLabel(key, field, value) {
		const patch = this.selectedPatch;
		if (!patch) return;
		if (key) (patch.edgeLabels[key] ??= { size: null, along: null, away: null })[field] = value;
		else patch.labels[EDGE_SETTINGS[field]] = value;
		this.updatePatchLabels(patch.id, true);
		this.changed();
	}

	setPatchColor(id, color) {
		const patch = this.graph.getPatch(id);
		if (!patch) return;
		patch.color = color;
		this.view3D.update();
		if (this.show2D) this.rebuild2D();
		this.updateSvg();
		this.viewBooklet.update();
		this.viewCover.update();
	}

	randomPatchColor() {
		this.setPatchColor(this.state.selected, PatchGraph.randomColor());
		this.changed();
	}

	// ----- colouring (printed colours of the patches) -----

	/// sets the printed colour of patches (default: the selected ones)
	setPaint(color, ids = [...this.selection]) {
		const patches = ids.map(id => this.graph.getPatch(id)).filter(Boolean);
		if (!patches.length) return;
		patches.forEach(p => { p.paint = color.toLowerCase(); });
		this.onPaintChange();
	}

	/// gives every patch the colour of the selected one
	paintAll() {
		const patch = this.selectedPatch;
		if (!patch || !this.graph.patches.length) return;
		this.setPaint(patch.paint ?? WHITE, this.graph.patches.map(p => p.id));
		this.message(`Every patch is now ${patch.paint ?? WHITE}`);
	}

	/// G + click in the colouring view: the clicked patch takes the colour of the selected one
	copyPaint(id) {
		const source = this.selectedPatch, target = id === null ? null : this.graph.getPatch(id);
		if (!target) return;
		if (!source) { this.message('Select a patch first: its colour is the one given', true); return; }
		if (target === source) return;
		this.setPaint(source.paint ?? WHITE, [target.id]);
		this.message(`${this.graph.patchLabel(target.id)} takes the colour of ${this.graph.patchLabel(source.id)}`);
	}

	onPaintChange() {
		this.view3D.updateColors();
		this.updateSvg();
		this.viewBooklet.update();
		this.viewCover.update();
		if (this.show2D) this.rebuild2D();
		this.changed();
	}

	// ---------- views ----------

	/// size of the mesh's bounding box at the current scale, in mm (null: no mesh)
	printSize() {
		const box = this.mesh?.bbox;
		return box && !box.isEmpty() ? box.getSize(new THREE.Vector3()).multiplyScalar(this.state.scale) : null;
	}

	/// sets the scale so that the mesh measures mm along an axis (x, y or z)
	setPrintSize(axis, mm) {
		const length = this.printSize()?.[axis] / this.state.scale;
		if (length > 0 && mm > 0) this.set('scale', mm / length);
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
		onClick(pane, e => this.clickSvg(e));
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

	// ----- booklet -----

	setupBooklet() {
		this.viewBooklet = new ViewBooklet(document.getElementById('panebooklet'),
			() => ({ booklet: this.booklet, graph: this.graph }), () => this.changed());
	}

	setupCover() {
		this.viewCover = new ViewBooklet(document.getElementById('panecover'),
			() => ({ booklet: this.cover, graph: this.graph }), () => this.changed());
	}

	/// pictures being edited: those of the cover page when it is shown, else those of the booklet
	get pictures() {
		return this.showCover ? { model: this.cover, view: this.viewCover } : { model: this.booklet, view: this.viewBooklet };
	}

	get selectedPictures() {
		const { model, view } = this.pictures;
		return model.pictures.filter(p => view.selected.includes(p.id));
	}

	/// what the 3D (SVG) view shows, as a saved view; null (and a message) when there is nothing
	recordSvgView() {
		if (!this.graph.patches.length && !this.state.svgWholeMesh && !this.state.svgShowRest) {
			this.message('Nothing to save: create a patch first', true);
			return null;
		}
		if (!this.viewSvg.placed) this.copyViewpoint();
		const settings = Object.fromEntries(Object.entries(VIEW_SETTINGS).map(([key, name]) => [key, this.state[name]]));
		return recordView(this.graph, this.viewSvg.viewpoint(), settings);
	}

	/// saves what the 3D (SVG) view shows on the selected page of the booklet, or on the first empty one
	savePicture() {
		const view = this.recordSvgView();
		if (!view) return;
		const picture = this.booklet.add(view, this.viewBooklet.page);
		this.viewBooklet.update(false);
		this.changed();
		const name = this.booklet.pageName(picture.page);
		this.message(`Saved on ${/^\d/.test(name) ? 'page ' + name : 'the ' + name} of the booklet`);
	}

	/// adds what the 3D (SVG) view shows to the cover page
	sendToCover() {
		const view = this.recordSvgView();
		if (!view) return;
		this.cover.add(view);
		this.viewCover.update(false);
		this.changed();
		const n = this.cover.pictures.length;
		this.message(`Sent to the cover page (${n} picture${n > 1 ? 's' : ''})`);
	}

	/// shows the selected picture in the 3D (SVG) view, as it was when saved
	restorePicture() {
		const [picture, ...others] = this.selectedPictures;
		const view = picture?.view;
		if (!view || others.length) return;
		for (const [key, name] of Object.entries(VIEW_SETTINGS)) this.state[name] = view[key];
		for (const g of this.graph.groups) {
			const patches = this.graph.groupPatches(g.id);
			g.exploded = view.explodedGroups.includes(g.id);
			g.unlabelled = false; // saved per patch
			// a group with nothing to show is hidden as a whole
			g.hidden = patches.length > 0 && !patches.some(p => view.shown.includes(p.id));
			patches.forEach(p => {
				p.hidden = !g.hidden && !view.shown.includes(p.id);
				p.exploded = view.exploded.includes(p.id);
				p.unlabelled = (view.unlabelled ?? []).includes(p.id);
			});
		}
		if (!this.showSvg) this.setView('svg', true); // beside the booklet or the cover page, the one shown
		this.viewSvg.setViewpoint(view);
		this.updateSvg();
		this.changed();
	}

	/// deletes the selected pictures; the guides stay
	deletePictures() {
		const { model, view } = this.pictures;
		const ids = this.selectedPictures.filter(p => !p.guide).map(p => p.id);
		if (!ids.length) {
			if (this.selectedPictures.length) this.message('The cutting, folding and gluing pictures cannot be deleted', true);
			return;
		}
		model.remove(ids);
		view.select();
		view.update(false);
		this.changed();
	}

	/// shares the selected page, or the pages of the selected pictures, evenly between their pictures
	arrangePage() {
		const { model, view } = this.pictures;
		const pages = new Set(this.selectedPictures.map(p => p.page));
		if (view.page !== null) pages.add(view.page);
		if (model === this.cover) pages.add(0);
		pages.forEach(page => model.arrange(page));
		view.update(false);
	}

	setPictureLabelSize(size) {
		this.selectedPictures.forEach(p => { if (p.view) p.view.labelSize = size; });
		this.pictures.view.update();
	}

	/// sets ownTitle, margin, numbers, flip or pages
	setBooklet(key, value) {
		const booklet = this.booklet;
		if (key === 'pages') booklet.setPages(value);
		else booklet.rearranging(() => { booklet[key] = value; });
		this.viewBooklet.update(false);
		this.changed();
	}

	/// sets ownTitle, margin, format or orientation of the cover page
	setCover(key, value) {
		const cover = this.cover;
		if (key === 'format') cover.setFormat(value, cover.orientation);
		else if (key === 'orientation') cover.setFormat(cover.format, value);
		else cover.rearranging(() => { cover[key] = value; });
		this.viewCover.framed = true;
		this.viewCover.update(false);
		this.changed();
	}

	/// the cover page as a PDF (pdf: true) or SVG file, at its paper size
	exportCover(pdf) {
		if (pdf) {
			const name = this.state.fileName + '-cover.pdf';
			this.download(exportPagePdf(this.cover, this.graph), name, 'application/pdf');
			this.message(`Exported ${name} (${this.cover.format} ${this.cover.orientation})`);
			return;
		}
		const name = this.state.fileName + '-cover.svg';
		this.download(coverSvg(this.cover, this.graph), name, 'image/svg+xml');
		this.message(`Exported ${name}`);
	}

	/// forPrint: A4 sheets in printing order; otherwise the pages in reading order
	exportBooklet(forPrint) {
		if (!forPrint) {
			const name = this.state.fileName + '-booklet-screen.pdf';
			const { pdf, pages } = exportScreenPdf(this.booklet, this.graph);
			this.download(pdf, name, 'application/pdf');
			this.message(`Exported ${name} (${pages} pages)`);
			return;
		}
		const name = this.state.fileName + '-booklet-print.pdf';
		const { pdf, sheets } = exportPrintPdf(this.booklet, this.graph);
		this.download(pdf, name, 'application/pdf');
		this.message(`Exported ${name}: print its ${sheets} A4 sheet${sheets > 1 ? 's' : ''} at 100 %, on both sides, flipped on the ${this.booklet.flip} edge`);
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
		return { flapHeight: s.flapHeight / s.scale, fontSize: s.fontSize, scale: s.scale, side: s.side, fill: s.fill };
	}

	unfold() {
		const { flapHeight, side } = this.viewOptions();
		return unfoldAll(this.graph, flapHeight, side);
	}

	/// side of the patches drawn in 2D (see SIDES); the drawing is mirrored within the columns of pages it uses
	setSide(side) {
		if (side === this.state.side) return;
		const { spec, boxes } = this.pageCheck();
		if (boxes.size) {
			const list = [...boxes.values()];
			const ranges = spec && list.map(b => cellRange(b, spec));
			const [min, max] = spec
				? [Math.min(...ranges.map(r => r.c0)) * spec.pw, (Math.max(...ranges.map(r => r.c1)) + 1) * spec.pw]
				: [Math.min(...list.map(b => b.min.x)), Math.max(...list.map(b => b.max.x))];
			mirrorPlacement(this.graph, (min + max) / 2 / this.state.scale);
		}
		this.state.side = side;
		if (this.show2D) this.rebuild2D();
		this.changed();
	}

	/// view shown beside a view when side by side (null: none)
	companion(view) {
		return { '3D': '2D', paint: '2D', '2D': '3D', svg: this.state.pagesView, booklet: 'svg', cover: 'svg' }[view] ?? null;
	}

	/**
	 * Shows a view (see VIEWS), alone or side by side with its companion.
	 * The 3D (SVG) view goes with the booklet or the cover page, the one shown last.
	 */
	setView(view, split = this.state.split) {
		const was2D = this.show2D, wasSvg = this.showSvg, wasPages = this.showBooklet || this.showCover;
		if (view === 'booklet' || view === 'cover') this.state.pagesView = view;
		Object.assign(this.state, { view, split });
		const other = split ? this.companion(view) : null;
		this.shown = new Set(other ? [view, other] : [view]);
		this.panes.classList.toggle('split', !!other);
		this.vp3D.pane.classList.toggle('hidden', !this.show3DPane);
		this.view3D.setPaintMode(this.showPaint);
		this.vp2D.pane.classList.toggle('hidden', !this.show2D);
		this.viewSvg.pane.classList.toggle('hidden', !this.showSvg);
		this.viewBooklet.pane.classList.toggle('hidden', !this.showBooklet);
		this.viewCover.pane.classList.toggle('hidden', !this.showCover);
		// the vector view starts from the viewpoint of the 3D view, and keeps its own while the booklet is made
		if (this.showSvg && !wasSvg && !(wasPages && this.viewSvg.placed)) this.copyViewpoint();
		if (this.showBooklet) this.viewBooklet.update(false);
		if (this.showCover) this.viewCover.update(false);
		this.updateSvg();
		this.vp3D.resize();
		this.vp2D.resize();
		this.view3D.setHover(null);

		if (this.show2D && !was2D) this.rebuild2D(true);
		else if (this.show2D) this.frame2D();
		if (!this.show2D) this.view2D.clear();
		this.updateHelp();
		this.changed();
	}

	toggleSplit() {
		this.setView(this.state.view, !this.state.split);
	}

	updateHelp() {
		this.help.update(this.state.view, this.state.editMode);
	}

	rebuild2D(frame = false) {
		const { selected, selectedEdge } = this.state;
		this.view2D.selectedEdge = selectedEdge && selected !== null ? { patchId: selected, key: selectedEdge } : null;
		this.view2D.selection = new Set(this.selection);
		this.view2D.rebuild(this.graph, this.viewOptions());
		this.view2D.setLabelsVisible(this.state.showLabels);
		this.updatePages();
		if (frame) this.frame2D();
	}

	autoArrange() {
		const layouts = this.unfold();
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
			const list = this.unfold();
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
		const layouts = this.unfold();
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
		if (this.show3DPane) this.frame3D();
		if (this.show2D) this.frame2D();
		if (this.showSvg) this.frame3D(this.viewSvg.camera, this.viewSvg.controls);
		if (this.showBooklet) this.viewBooklet.frame();
		if (this.showCover) this.viewCover.frame();
	}

	/// whole mesh seen from the front, in the 3D view or the 3D (SVG) view
	frame3D(camera = this.vp3D.camera, controls = this.orbit3D) {
		const center = this.view3D.root.position;
		const dist = this.mesh.size * 1.4;
		controls.target.copy(center);
		camera.position.copy(center).add(new THREE.Vector3(0, 0, dist));
		camera.up.set(0, 1, 0);
		camera.near = dist * 0.01;
		camera.far = dist * 100;
		camera.updateProjectionMatrix();
		controls.update();
	}

	frame2D() {
		const camera = this.vp2D.camera;
		const box = this.view2D.bounds();
		if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, 0), new THREE.Vector3(1, 1, 0));
		const center = box.getCenter(new THREE.Vector3());
		const size = box.getSize(new THREE.Vector3());
		const w = this.vp2D.width || window.innerWidth, h = this.vp2D.height || window.innerHeight;
		const aspect = w / h;
		const half = Math.max(size.y, size.x / aspect) * 0.6;
		Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half, zoom: 1 });
		camera.position.set(center.x, center.y, 10);
		this.orbit2D.target.set(center.x, center.y, 0);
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
		if (key === '?') this.help.toggle();
		if (key === 'escape' && this.help.open) {
			this.help.toggle(false);
			return;
		}
		if (key === 'g') this.gHeld = true;
		if (key === 'shift') {
			this.shiftHeld = true;
			this.updateHover3D();
		}
		if (key === ' ' && this.show3DPane) {
			e.preventDefault();
			if (!this.spaceHeld) {
				this.spaceHeld = true;
				this.updateGizmo3D();
			}
		}
		if (key === 'escape') {
			if (this.show2D || this.show3DPane) this.selectPatch(null);
			if (this.showBooklet || this.showCover) this.pictures.view.select();
		}
		if (this.showBooklet || this.showCover) {
			if (key === 'delete' || key === 'backspace') this.deletePictures();
		}
		if (key === 'tab') {
			e.preventDefault();
			const order = Object.keys(VIEWS);
			const step = e.shiftKey ? order.length - 1 : 1;
			this.setView(order[(order.indexOf(this.state.view) + step) % order.length]);
		}
		// letters, without Ctrl / Cmd / Alt (browser shortcuts)
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const action = {
			f: () => this.frame(),
			v: () => this.toggleSplit(),
			h: () => this.gui.toggleSidebar(),
			...this.show2D && { t: () => this.set('transformMode', 'translate'), r: () => this.set('transformMode', 'rotate') },
			...this.show3D && { a: () => this.set('editMode', 'Add'), d: () => this.set('editMode', 'Delete'), s: () => this.set('editMode', 'Select') },
		}[key];
		action?.();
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

	pick3D(event) {
		this.raycaster.setFromCamera(this.vp3D.ndc(event), this.vp3D.camera);
		return this.view3D.pick(this.raycaster);
	}

	click3D(event) {
		const pick = this.pick3D(event);
		if (!pick) return;
		const g = this.graph;
		const patchOf = f => (f >= 0 ? g.facePatch[f] : null);
		if (this.showPaint) return this.clickPaint(event, patchOf(pick.face));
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
				this.clickSelect(event, patchOf(pick.face));
				break;
		}
		this.lastPointer3D = event;
		this.updateHover3D();
	}

	/// click on a patch (id) or the background (null): selects it; Ctrl + click: adds it to the selection or removes it
	clickSelect(event, id) {
		if ((event.ctrlKey || event.metaKey) && id !== null) this.toggleSelected(id);
		else this.selectPatch(id);
	}

	/// colouring view: selects the patch (Ctrl: several); with G held: gives it the colour of the selected one
	clickPaint(event, id) {
		if (this.gHeld) this.copyPaint(id);
		else this.clickSelect(event, id);
	}

	/// explodes / attaches a patch; with Ctrl: hides it; with Shift: the same for its group
	clickSvg(event) {
		const patch = this.graph.getPatch(this.viewSvg.pickPatch(event));
		if (!patch) return;
		if (this.gHeld) return this.moveToGroup(patch.id);
		const target = event.shiftKey ? this.graph.getGroup(patch.group) : patch;
		if (event.ctrlKey || event.metaKey) target.hidden = true;
		else target.exploded = !target.exploded;
		this.updateSvg();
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
		// clicks on patches are handled by setupDrag2D: here the background deselects (not with Ctrl)
		if (!event.ctrlKey && !event.metaKey) this.selectPatch(this.view2D.pickPatch(this.raycaster));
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
		this.download(saveProject(this.graph, this.state, this.booklet, this.cover), this.state.fileName + '.off', 'text/plain');
	}

	exportSvg() {
		if (!this.graph.patches.length) {
			this.message('Nothing to export: create a patch first', true);
			return;
		}
		const s = this.state;
		const { svg, back } = exportSvg(this.graph, this.printOptions());
		this.download(svg, s.fileName + '.svg', 'image/svg+xml');
		// the colours on the back of the sheet, in a second file (after the first one: browsers may ask to allow both)
		if (back) setTimeout(() => this.download(back, s.fileName + '-back.svg', 'image/svg+xml'), 300);
		if (this.show2D) this.rebuild2D(); // new patches may have been auto-arranged
		if (back) this.message(`Exported ${s.fileName}.svg and ${s.fileName}-back.svg: the colours, mirrored, to print on the back (flipped on the ${s.duplexFlip} edge)`);
	}

	exportPdf() {
		if (!this.graph.patches.length) {
			this.message('Nothing to export: create a patch first', true);
			return;
		}
		const s = this.state;
		const spec = pageSpec(s);
		const { pdf, pages, sheets, hasBack } = exportPdf(this.graph, this.printOptions(), spec);
		this.download(pdf, s.fileName + '.pdf', 'application/pdf');
		if (this.show2D) this.rebuild2D();
		const crossing = spec ? [...this.pageCheck().crossing].map(id => this.graph.patchLabel(id)) : [];
		this.message(`Exported ${s.fileName}.pdf (${pages} page${pages > 1 ? 's' : ''}` +
			(hasBack ? `: ${sheets} sheet${sheets > 1 ? 's' : ''} to print on both sides, flipped on the ${s.duplexFlip} edge` : '') + ')' +
			(crossing.length ? ` — ${crossing.join(', ')} span${crossing.length > 1 ? '' : 's'} several pages` : ''), crossing.length > 0);
	}

	printOptions() {
		const s = this.state;
		return { scale: s.scale, flapHeight: s.flapHeight, fontSize: s.fontSize, fill: s.fill, bleed: s.bleed, duplexFlip: s.duplexFlip, side: s.side };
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
