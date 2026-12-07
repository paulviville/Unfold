import { GUI } from '../CMapJS/Libs/dat.gui.module.js';
import { PatchGraph, LABEL_ANCHORS, defaultLabels } from './patchGraph.js';
import { PAGE_FORMATS } from './pdfExport.js';
import { unfoldPatch, computeEdgeNumbers, edgeKey, edgeLabelSettings } from './unfold.js';
import { SVG3D_SHADING, SVG3D_EDGES } from './viewSvg3d.js';
import { CALLOUT_MODES } from './callouts.js';

/**
 * dat.gui sidebar. `refresh()` re-syncs every control with the app state.
 */
export function createGui(app) {
	const state = app.state;
	const gui = new GUI({ width: 300 });

	// proxy object holding values that are not plain state fields
	const ui = {
		get preset() { return state.preset; }, // the loaded example, until another one is confirmed
		set preset(name) { app.loadPreset(name); },
		patch: '',
		color: '#ffffff',
		patchCount: '',
		patchGroup: '',   // group of the selected patch
		activeGroup: '',  // group of new patches
		newGroup: () => {
			// the new group becomes the group of new patches, and takes the selected patch
			const graph = app.graph;
			const group = graph.createGroup(true);
			graph.activeGroup = group.id;
			if (state.selected !== null) graph.setPatchGroup(state.selected, group.id);
			else graph.notify();
		},
		deleteGroup: () => {
			const graph = app.graph;
			const id = graph.activeGroup;
			const n = graph.groupPatches(id).length;
			if (graph.groups.length < 2) { app.message('The last group cannot be deleted', true); return; }
			if (n && !confirm(`Delete group ${graph.groupLabel(id)}? Its ${n} patch(es) move to another group.`)) return;
			graph.removeGroup(id);
		},
		// label settings of the selected patch (effective values)
		edgeSize: 3,
		edgeAlong: 0,
		edgeAway: 0,
		// selected edge number (effective values)
		edge: '',
		edgeOwnSize: 3,
		edgeOwnAlong: 0,
		edgeOwnAway: 0,
		resetEdge: () => {
			const patch = selectedPatch();
			if (!patch || !state.selectedEdge) return;
			delete patch.edgeLabels[state.selectedEdge];
			if (app.show2D) app.rebuild2D();
			refresh();
		},
		patchSize: 5,
		anchor: 'center',
		dx: 0,
		dy: 0,
		open: () => app.openFile(),
		save: () => app.saveProject(),
		exportSvg: () => app.exportSvg(),
		exportPdf: () => app.exportPdf(),
		randomColor: () => {
			if (state.selected === null) return;
			app.setPatchColor(state.selected, PatchGraph.randomColor());
			refresh();
		},
		deletePatch: () => {
			if (state.selected !== null) app.graph.removePatch(state.selected);
		},
		clearAll: () => {
			if (!app.graph.patches.length || !confirm('Remove all patches?')) return;
			app.graph.clear();
		},
		resetLabels: () => {
			const patch = selectedPatch();
			if (!patch) return;
			patch.labels = defaultLabels();
			patch.edgeLabels = {};
			app.updatePatchLabels(patch.id, true);
			refresh();
		},
		labelsToAll: () => {
			const patch = selectedPatch();
			if (!patch) return;
			app.graph.patches.forEach(p => { p.labels = { ...patch.labels }; });
			app.updatePatchLabels(patch.id, true);
		},
		showAll: () => app.showAll(),
		explodeAll: () => app.setAllPatches('exploded', true),
		attachAll: () => app.setAllPatches('exploded', false),
		exportSvg3D: () => app.exportSvg3D(),
		autoArrange: () => app.autoArrange(),
		arrangeOnPages: () => app.arrangeOnPages(),
		frame: () => app.frame(),
		refreshViews: () => app.refreshViews(),
		resetRotation: () => app.setRotation({ x: 0, y: 0, z: 0 }),
	};

	// ----- File -----
	const file = gui.addFolder('File');
	const presets = { '—': '', ...Object.fromEntries(Object.keys(app.presets).map(name => [name, name])) };
	file.add(ui, 'preset', presets).name('example mesh');
	file.add(ui, 'open').name('Open mesh / project…');
	file.add(ui, 'save').name('Save project (.off)');
	file.add(ui, 'exportSvg').name('Export SVG');
	file.add(ui, 'exportPdf').name('Export PDF');
	file.add(ui, 'exportSvg3D').name('Export 3D SVG (3D (SVG) view)');
	file.open();

	// ----- View -----
	const view = gui.addFolder('View');
	view.add(state, 'layout', { '3D': '3D', '2D': '2D', 'side by side': 'split', '3D (SVG)': 'svg' }).name('view (Tab)').onChange(l => app.setLayout(l));
	view.add(state, 'showSkeleton').name('show skeleton').onChange(on => {
		app.view3D.showSkeleton = on;
		app.view3D.updateSkeleton();
	});
	view.add(state, 'showLabels').name('show labels (2D)').onChange(on => app.view2D.setLabelsVisible(on));
	view.add(ui, 'frame').name('Frame all');
	view.add(ui, 'refreshViews').name('Refresh views');
	view.open();

	// ----- 3D (SVG) view -----
	const vector = gui.addFolder('3D (SVG) view');
	const redraw = () => app.updateSvg();
	vector.add(state, 'svgShading', SVG3D_SHADING).name('shading').onChange(redraw);
	vector.add(state, 'svgEdges', SVG3D_EDGES).name('edges').onChange(redraw);
	vector.add(state, 'svgGroupExplode', 0, 2, 0.01).name('group explode distance').onChange(redraw);
	vector.add(state, 'svgExplode', 0, 1, 0.01).name('patch explode distance').onChange(redraw);
	vector.add(state, 'svgShowRest').name('show rest of mesh').onChange(redraw);
	vector.add(state, 'svgWholeMesh').name('whole mesh, thick edges').onChange(redraw);
	vector.add(state, 'svgLabels', CALLOUT_MODES).name('patch numbers').onChange(redraw);
	vector.add(state, 'svgLabelSize', 6, 40, 1).name('patch number size (px)').onChange(redraw);
	// groups: "all groups" row of the list in the view
	vector.add(ui, 'showAll').name('Show all groups and patches');
	vector.add(ui, 'explodeAll').name('Explode all patches');
	vector.add(ui, 'attachAll').name('Attach all patches');

	// ----- 3D view: graph editing and object orientation -----
	const edit = gui.addFolder('3D editing');
	edit.add(state, 'editMode', ['Add', 'Delete', 'Select']).name('mode (A/D/S)').onChange(m => app.setEditMode(m));
	edit.add(state, 'rotateGizmo').name('rotation gizmo (Space)').onChange(on => app.setRotateGizmo(on));
	edit.add(ui, 'resetRotation').name('Reset rotation');
	edit.open();

	// ----- Patches -----
	const patches = gui.addFolder('Patches');
	const countCtrl = patches.add(ui, 'patchCount').name('patches');
	countCtrl.domElement.querySelector('input').disabled = true;
	let patchCtrl = patches.add(ui, 'patch', []).name('selected');
	const colorCtrl = patches.addColor(ui, 'color').name('color').onChange(c => {
		if (state.selected !== null) app.setPatchColor(state.selected, c);
	});
	let patchGroupCtrl = patches.add(ui, 'patchGroup', []).name("patch's group");
	patches.add(ui, 'randomColor').name('Random color');
	patches.add(ui, 'deletePatch').name('Delete selected patch');
	patches.add(ui, 'clearAll').name('Delete all patches');
	patches.open();

	// ----- Groups -----
	const groups = gui.addFolder('Groups');
	let activeGroupCtrl = groups.add(ui, 'activeGroup', []).name('selected group');
	groups.add(ui, 'newGroup').name('New group (with selected patch)');
	groups.add(ui, 'deleteGroup').name('Delete selected group');
	groups.domElement.title = 'New patches go to the selected group. Hold G and click a patch (3D, 2D or 3D (SVG) view) to move it to the selected group.';
	groups.open();

	// ----- Labels of the selected patch -----
	const labels = gui.addFolder('Labels (selected patch)');
	const setLabel = (key, sizeChanged) => value => {
		const patch = selectedPatch();
		if (!patch) return;
		patch.labels[key] = value;
		app.updatePatchLabels(patch.id, sizeChanged);
	};
	labels.add(ui, 'edgeSize', 0.5, 30, 0.1).name('edge numbers (mm)').onFinishChange(setLabel('edgeSize', true));
	labels.add(ui, 'edgeAlong', -50, 50, 0.1).name('edge nb. along edge (mm)').onFinishChange(setLabel('edgeAlong', true));
	labels.add(ui, 'edgeAway', -20, 20, 0.1).name('edge nb. from edge (mm)').onFinishChange(setLabel('edgeAway', true));
	labels.add(ui, 'patchSize', 0.5, 60, 0.1).name('patch number (mm)').onFinishChange(setLabel('patchSize', true));
	labels.add(ui, 'anchor', LABEL_ANCHORS).name('patch number at').onChange(setLabel('anchor', false));
	labels.add(ui, 'dx', -200, 200, 0.5).name('offset x (mm)').onChange(setLabel('dx', false));
	labels.add(ui, 'dy', -200, 200, 0.5).name('offset y (mm)').onChange(setLabel('dy', false));
	labels.add(ui, 'labelsToAll').name('Apply to all patches');
	labels.add(ui, 'resetLabels').name('Reset to defaults');
	labels.open();

	// ----- one edge number of the selected patch -----
	const edgeFolder = gui.addFolder('Edge number (selected edge)');
	let edgeCtrl = edgeFolder.add(ui, 'edge', {}).name('edge (Alt+click in 2D)');
	edgeFolder.add(ui, 'edgeOwnSize', 0.5, 30, 0.1).name('size (mm)').onFinishChange(v => app.setEdgeLabel('size', v));
	edgeFolder.add(ui, 'edgeOwnAlong', -50, 50, 0.1).name('along edge (mm)').onFinishChange(v => app.setEdgeLabel('along', v));
	edgeFolder.add(ui, 'edgeOwnAway', -20, 20, 0.1).name('from edge (mm)').onFinishChange(v => app.setEdgeLabel('away', v));
	edgeFolder.add(ui, 'resetEdge').name('Use patch settings');
	edgeFolder.open();

	// ----- 2D layout -----
	const layout = gui.addFolder('2D layout');
	layout.add(state, 'transformMode', ['translate', 'rotate']).name('gizmo (T/R)').onChange(m => app.setTransformMode(m));
	layout.add(ui, 'autoArrange').name('Auto arrange');
	layout.open();

	// ----- Pages (PDF) -----
	const pages = gui.addFolder('Pages (PDF)');
	const updatePages = () => app.updatePages();
	pages.add(state, 'pageFormat', PAGE_FORMATS).name('paper').onChange(updatePages);
	pages.add(state, 'pageOrientation', ['portrait', 'landscape']).name('orientation').onChange(updatePages);
	pages.add(state, 'pageMargin', 0, 30, 1).name('margin (mm)').onFinishChange(updatePages);
	pages.add(state, 'showPages').name('show page grid (2D)').onChange(updatePages);
	pages.add(ui, 'arrangeOnPages').name('Arrange on pages');
	pages.open();

	// ----- print settings (SVG / PDF export) -----
	const svg = gui.addFolder('Print (SVG / PDF)');
	const rebuild = () => app.show2D && app.rebuild2D();
	svg.add(state, 'scale').min(1e-6).name('scale (mm / unit)').onFinishChange(rebuild);
	svg.add(state, 'flapHeight', 0, 30).name('flap height (mm)').onFinishChange(rebuild);
	svg.add(state, 'fontSize', 1, 20).name('default label size (mm)').onFinishChange(() => { rebuild(); refresh(); });
	svg.add(state, 'fillFaces').name('fill faces with color');

	const selectedPatch = () => (state.selected !== null ? app.graph.getPatch(state.selected) : null);
	const updateAll = folder => {
		folder.__controllers.forEach(c => c.updateDisplay());
		Object.values(folder.__folders).forEach(updateAll);
	};
	/// dims and locks a folder or a controller row
	const enable = (el, on) => {
		el.style.opacity = on ? 1 : 0.4;
		el.style.pointerEvents = on ? '' : 'none';
	};
	const row = ctrl => ctrl.domElement.parentElement.parentElement;
	/// dat.gui can only change the choices of a dropdown by replacing it: only when they change
	const setOptions = (ctrl, options, name, onChange) => {
		const key = JSON.stringify(options);
		if (ctrl.optionsKey === key) return ctrl;
		const next = ctrl.options(options).name(name).onChange(onChange);
		next.optionsKey = key;
		return next;
	};

	function refresh() {
		const graph = app.graph;
		// patches listed group by group
		const options = Object.fromEntries(graph.groups.flatMap(g => graph.groupPatches(g.id)).map(p => [graph.patchLabel(p.id), p.id]));
		const groupOptions = Object.fromEntries(graph.groups.map(g => [`${graph.groupLabel(g.id)} (${graph.groupPatches(g.id).length} patches)`, g.id]));
		ui.activeGroup = graph.activeGroup;
		ui.patchCount = String(graph.patches.length);
		ui.patch = state.selected ?? '';
		const patch = state.selected !== null ? graph.getPatch(state.selected) : null;
		if (patch) {
			ui.color = patch.color;
			ui.patchGroup = patch.group;
			const l = patch.labels;
			ui.edgeSize = l.edgeSize ?? state.fontSize;
			ui.patchSize = l.patchSize ?? state.fontSize * 1.8;
			Object.assign(ui, { anchor: l.anchor, dx: l.dx, dy: l.dy, edgeAlong: l.edgeAlong, edgeAway: l.edgeAway });
		}

		// numbered cut sides of the selected patch
		const edgeOptions = { '(none)': '' };
		let cut = null;
		if (patch) {
			const layout = (app.show2D && app.view2D.layouts?.get(patch.id)) || unfoldPatch(graph, patch.id, computeEdgeNumbers(graph), 0);
			const cuts = layout.cuts.filter(c => c.number).sort((a, b) => a.number - b.number);
			for (const c of cuts) {
				// an edge cut inside the patch is numbered on both of its sides
				const twice = cuts.filter(o => o.number === c.number).length > 1;
				edgeOptions[twice ? `${c.number} (face ${c.f})` : String(c.number)] = edgeKey(c.f, c.e);
			}
			cut = cuts.find(c => edgeKey(c.f, c.e) === state.selectedEdge) ?? null;
		}
		ui.edge = cut ? state.selectedEdge : '';
		if (cut) {
			const s = edgeLabelSettings(patch, cut, state.fontSize);
			Object.assign(ui, { edgeOwnSize: s.size, edgeOwnAlong: s.along, edgeOwnAway: s.away });
		}

		// handlers read app.graph: the graph is replaced when a file is loaded
		patchCtrl = setOptions(patchCtrl, options, 'selected', v => app.selectPatch(Number(v)));
		patchGroupCtrl = setOptions(patchGroupCtrl, groupOptions, "patch's group", v => {
			if (state.selected === null) return;
			app.graph.activeGroup = Number(v);
			// a move refreshes the sidebar through the graph change
			if (!app.graph.setPatchGroup(state.selected, Number(v))) refresh();
		});
		activeGroupCtrl = setOptions(activeGroupCtrl, groupOptions, 'selected group', v => { app.graph.activeGroup = Number(v); });
		edgeCtrl = setOptions(edgeCtrl, edgeOptions, 'edge (Alt+click in 2D)', v => app.selectEdge(v || null));
		updateAll(gui);
		// patch settings only with a patch selected
		[row(colorCtrl), row(patchGroupCtrl), labels.domElement, edgeFolder.domElement].forEach(el => enable(el, !!patch));
		// the edge selector stays usable; the settings only with an edge selected
		edgeFolder.__controllers.filter(c => c !== edgeCtrl).forEach(c => enable(row(c), !!cut));
	}

	gui.refresh = refresh;
	refresh();
	return gui;
}
