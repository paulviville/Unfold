import * as THREE from '../CMapJS/Libs/three.module.js';
import { GUI } from '../CMapJS/Libs/dat.gui.module.js';
import { LABEL_ANCHORS, WHITE } from './patchGraph.js';
import { FILL_MODES } from './printLayout.js';
import { PAGE_FORMATS } from './pdfExport.js';
import { SIDES, edgeKey, edgeLabelSettings, patchLabelSize } from './unfold.js';
import { SVG3D_SHADING, SVG3D_EDGES } from './viewSvg3d.js';
import { CALLOUT_MODES } from './callouts.js';
import { FLIP_MODES, MAX_PAGES } from './booklet.js';
import { COVER_FORMATS } from './cover.js';
import { escapeXml } from './drawing.js';

/**
 * Tabs at the top of the page (one per view) and dat.gui sidebar.
 *
 * The sidebar has one function per folder. Each adds its controls and returns
 * its refresh function, which brings them up to date with the app; the actions
 * themselves are methods of the app. `gui.refresh()` refreshes everything and
 * shows the folders that are useful in the current view.
 */
export function createGui(app) {
	const gui = new GUI({ width: 300, autoPlace: false, hideable: true, resizable: true });
	document.getElementById('sidebar').append(gui.domElement);
	const refreshTabs = createTabs(app);
	const folders = [
		{ build: fileFolder, title: 'File', open: true },
		{ build: viewFolder, title: 'View', open: true },
		{ build: editFolder, title: '3D editing', open: true, shown: () => app.show3D },
		{ build: paintFolder, title: 'Colouring', open: true, shown: () => app.showPaint },
		{ build: patchFolder, title: 'Patches & groups' },
		{ build: labelFolder, title: 'Labels', shown: () => app.show2D },
		{ build: printFolder, title: 'Layout & print', open: true, shown: () => app.show2D },
		{ build: svgFolder, title: '3D (SVG)', open: true, shown: () => app.showSvg },
		{ build: bookletFolder, title: 'Booklet', open: true, shown: () => app.showBooklet },
		{ build: coverFolder, title: 'Cover page', open: true, shown: () => app.showCover },
	].map(({ build, title, open, shown }) => {
		const folder = gui.addFolder(title);
		const refresh = build(folder, app);
		if (open) folder.open();
		return { folder, refresh, shown };
	});

	gui.refresh = () => {
		refreshTabs();
		for (const { folder, refresh, shown } of folders) {
			const on = !shown || shown();
			folder.domElement.parentElement.style.display = on ? '' : 'none';
			if (!on) continue;
			refresh?.();
			updateDisplay(folder);
		}
	};
	gui.refresh();
	return gui;
}

/// returns the function that marks the tab of the current view
function createTabs(app) {
	const tabs = Object.entries(app.layouts).map(([name, layout]) => {
		const button = document.createElement('button');
		button.textContent = name;
		button.title = 'Tab key: next view';
		button.addEventListener('click', () => {
			app.setLayout(layout);
			button.blur(); // Space stays a shortcut
		});
		return { button, layout };
	});
	document.getElementById('tabs').append(...tabs.map(t => t.button));
	return () => tabs.forEach(({ button, layout }) => {
		if (layout === app.state.layout) button.setAttribute('aria-current', 'page');
		else button.removeAttribute('aria-current');
	});
}

// ---------- folders ----------

function fileFolder(folder, app) {
	const ui = {
		get preset() { return app.state.preset; }, // the loaded example, until another one is confirmed
		set preset(name) { app.loadPreset(name); },
	};
	const presets = { '—': '', ...Object.fromEntries(Object.keys(app.presets).map(name => [name, name])) };
	tip(folder.add(ui, 'preset', presets).name('example mesh'), 'Loads an example, replacing the current project');
	button(folder, 'Open mesh / project…', () => app.openFile(), '.off (mesh or saved project), .obj, .ply or .stl');
	button(folder, 'Save project', () => app.saveProject(), 'As an .off file, readable as a plain mesh');
	button(folder, 'Export 2D SVG', () => app.exportSvg(), 'The unfolded patches, in millimetres');
	button(folder, 'Export 2D PDF', () => app.exportPdf(), 'The unfolded patches at 1:1, on the pages of the 2D view');
	button(folder, 'Export 3D SVG', () => app.exportSvg3D(), 'The image of the 3D (SVG) view');
}

function viewFolder(folder, app) {
	const state = app.state;
	button(folder, 'Frame all', () => app.frame(), 'Centers the visible views on their content');
	folder.add(state, 'showSkeleton').name('show skeleton').onChange(on => app.setSkeletonVisible(on));
	tip(folder.add(state, 'showLabels').name('show numbers').onChange(on => app.view2D.setLabelsVisible(on)),
		'Edge and patch numbers in the 2D view (always exported)');
}

function editFolder(folder, app) {
	const state = app.state;
	tip(folder.add(state, 'editMode', ['Add', 'Delete', 'Select']).name('mode').onChange(m => app.setEditMode(m)),
		'Keys A, D, S; hold Shift to delete in any mode');
	tip(folder.add(state, 'rotateGizmo').name('rotation gizmo').onChange(on => app.setRotateGizmo(on)), 'Or hold Space');
	button(folder, 'Reset rotation', () => app.setRotation({ x: 0, y: 0, z: 0 }));
}

/// printed colours of the patches (3D colouring view)
function paintFolder(folder, app) {
	const ui = { paint: WHITE };
	const paint = tip(folder.addColor(ui, 'paint').name('colour').onChange(c => app.setPaint(c)),
		'Printed colour of the selected patches (Ctrl + click to select several). Hold G and click a patch to give it this colour.');
	const ofPatch = [
		button(folder, 'White', () => app.setPaint(WHITE), 'The selected patches go back to white'),
		button(folder, 'Apply to all patches', () => app.paintAll(), 'Every patch takes the colour of the selected one'),
	];
	return () => {
		const selected = app.selectedPatch;
		if (selected) ui.paint = selected.paint ?? WHITE;
		[paint, ...ofPatch].forEach(c => enable(c, !!selected));
	};
}

function patchFolder(folder, app) {
	const ui = { patch: '', color: '#ffffff', patchGroup: '', activeGroup: '', groupName: '' };
	const patch = dropdown(folder, ui, 'patch', 'selected patch', id => app.selectPatch(Number(id)));
	const color = folder.addColor(ui, 'color').name('color').onChange(c => app.setPatchColor(app.state.selected, c));
	const patchGroup = dropdown(folder, ui, 'patchGroup', "patch's group", id => app.setSelectedPatchGroup(Number(id)));
	const ofPatch = [
		button(folder, 'Random color', () => app.randomPatchColor()),
		button(folder, 'Delete selected patch', () => app.deletePatch()),
	];
	const deleteAll = button(folder, 'Delete all patches', () => app.deleteAllPatches());
	const activeGroup = dropdown(folder, ui, 'activeGroup', 'selected group', id => { app.graph.activeGroup = Number(id); app.gui.refresh(); },
		'New patches go to this group. Hold G and click a patch, in any view, to move it here.');
	let renamed = null; // group selected while typing: a click on a patch may select another one
	tip(folder.add(ui, 'groupName').name('group name')
		.onChange(() => { renamed ??= app.graph.activeGroup; })
		.onFinishChange(name => {
			const id = renamed;
			renamed = null;
			if (id !== null) app.renameGroup(id, name);
		}), 'Renames the selected group; empty: back to its letter');
	button(folder, 'New group', () => app.newGroup(), 'Takes the selected patch');
	button(folder, 'Delete selected group', () => app.deleteGroup(), 'Its patches move to another group');

	return () => {
		const graph = app.graph, selected = app.selectedPatch;
		const count = graph.patches.length;
		folder.name = `Patches & groups (${count} patch${count === 1 ? '' : 'es'})`;
		Object.assign(ui, { patch: selected?.id ?? '', activeGroup: graph.activeGroup });
		if (renamed === null) ui.groupName = graph.groupLabel(graph.activeGroup);
		if (selected) Object.assign(ui, { color: selected.color, patchGroup: selected.group });
		// patches listed group by group
		patch.setOptions(Object.fromEntries(graph.groups.flatMap(g => graph.groupPatches(g.id)).map(p => [graph.patchLabel(p.id), p.id])));
		const groups = Object.fromEntries(graph.groups.map(g => [`${graph.groupLabel(g.id)} (${graph.groupPatches(g.id).length})`, g.id]));
		patchGroup.setOptions(groups);
		activeGroup.setOptions(groups);
		[color, patchGroup.ctrl, ...ofPatch].forEach(c => enable(c, !!selected));
		enable(deleteAll, count > 0);
	};
}

function labelFolder(folder, app) {
	const state = app.state;
	tip(folder.add(state, 'fontSize', 1, 20).name('default size').onFinishChange(() => app.updatePrintSettings()),
		'mm, for the patches without a size of their own');

	// ----- numbers of the edges of the selected patch, all or one of them (effective values) -----
	const edgeFolder = folder.addFolder('Edge numbers');
	const edges = { edge: '', size: 3, along: 0, away: 0 };
	const edge = dropdown(edgeFolder, edges, 'edge', 'edge', key => app.selectEdge(key || null),
		'Edge number to change: every one of the selected patch, or a single one (Alt+click its edge in the 2D view)');
	const setEdges = key => value => app.setEdgeLabel(edges.edge || null, key, value);
	const ofEdges = [
		tip(edgeFolder.add(edges, 'size', 0.5, 30, 0.1).name('size').onFinishChange(setEdges('size')), 'mm'),
		tip(edgeFolder.add(edges, 'along', -50, 50, 0.1).name('shift').onFinishChange(setEdges('along')), 'mm along the edge'),
		tip(edgeFolder.add(edges, 'away', -20, 20, 0.1).name('gap').onFinishChange(setEdges('away')), 'mm from the edge'),
	];
	const resetEdge = button(edgeFolder, 'Use patch settings', () => app.resetEdgeLabel(), 'The single edge number follows the others again');

	// ----- number of the selected patch (effective values) -----
	const patchFolder = folder.addFolder('Patch number');
	const number = { patchSize: 5, anchor: 'center', dx: 0, dy: 0 };
	const setNumber = key => value => app.setPatchLabel(key, value);
	const ofNumber = [
		tip(patchFolder.add(number, 'patchSize', 0.5, 60, 0.1).name('size').onFinishChange(setNumber('patchSize')), 'mm'),
		tip(patchFolder.add(number, 'anchor', LABEL_ANCHORS).name('position').onChange(setNumber('anchor')), 'center: on the root face; otherwise outside a corner of the patch'),
		tip(patchFolder.add(number, 'dx', -200, 200, 0.5).name('x').onChange(setNumber('dx')), 'mm to the right'),
		tip(patchFolder.add(number, 'dy', -200, 200, 0.5).name('y').onChange(setNumber('dy')), 'mm upwards'),
	];
	edgeFolder.open();
	patchFolder.open();

	const ofPatch = [
		button(folder, 'Apply to all patches', () => app.copyLabelsToAll(), 'Settings of the selected patch, except those of single edges'),
		button(folder, 'Reset to defaults', () => app.resetPatchLabels(), 'All numbers of the selected patch'),
	];

	return () => {
		const patch = app.selectedPatch;
		// numbered cut sides of the patch; an edge cut inside the patch is numbered on both of its sides
		const cuts = (patch && app.view2D.layouts?.get(patch.id)?.cuts || []).filter(c => c.number).sort((a, b) => a.number - b.number);
		const twice = c => cuts.filter(o => o.number === c.number).length > 1;
		const cut = cuts.find(c => edgeKey(c.f, c.e) === state.selectedEdge);
		edges.edge = cut ? state.selectedEdge : '';
		if (patch) {
			Object.assign(edges, edgeLabelSettings(patch, cut, state.fontSize));
			Object.assign(number, patch.labels, { patchSize: patchLabelSize(patch, state.fontSize) });
		}
		edge.setOptions({ '(all)': '', ...Object.fromEntries(cuts.map(c => [twice(c) ? `${c.number} (face ${c.f})` : String(c.number), edgeKey(c.f, c.e)])) });
		[edge.ctrl, ...ofEdges, ...ofNumber, ...ofPatch].forEach(c => enable(c, !!patch));
		enable(resetEdge, !!cut && !!patch.edgeLabels[edges.edge]);
	};
}

function printFolder(folder, app) {
	const state = app.state;
	const updatePages = () => app.updatePages();
	const update = () => app.updatePrintSettings();
	const ui = {
		get side() { return state.side; },
		set side(side) { app.setSide(side); },
		x: 0, y: 0, z: 0, // mm, bounding box of the mesh at the current scale
	};
	tip(folder.add(state, 'transformMode', ['translate', 'rotate']).name('drag patches').onChange(m => app.setTransformMode(m)),
		'Keys T, R. Rotate: around the center of the selected patches, Shift for steps of 15°');
	button(folder, 'Auto arrange', () => app.autoArrange(), 'In rows, ignoring the pages');
	button(folder, 'Arrange on pages', () => app.arrangeOnPages(), 'Packs the patches so that none crosses a page border');
	const scale = tip(folder.add(state, 'scale').min(1e-6).name('scale').onFinishChange(update), 'mm per mesh unit');
	scale.__precision = 3; // shown decimals; dat.gui infers 0 from the default, and a step would round the value
	// mesh size along each axis: changing one sets the scale, and so the other two
	const extent = () => app.mesh?.bbox && !app.mesh.bbox.isEmpty() ? app.mesh.bbox.getSize(new THREE.Vector3()) : null;
	const sizes = ['x', 'y', 'z'].map(axis =>
		tip(folder.add(ui, axis).min(0).step(0.1).name(`size ${axis.toUpperCase()}`).onFinishChange(mm => {
			const length = extent()?.[axis];
			if (length > 0 && mm > 0) state.scale = mm / length;
			update();
		}), `mm, bounding box of the mesh along ${axis.toUpperCase()}; proportions are kept, the scale follows`));
	tip(folder.add(state, 'flapHeight', 0, 30).name('flap height').onFinishChange(update), 'mm');
	tip(folder.add(ui, 'side', SIDES).name('seen from'),
		'Side of the patches that is printed. inside: mirrored, so that the lines and numbers are hidden once assembled');
	tip(folder.add(state, 'fill', FILL_MODES).name('fill faces').onChange(() => app.updatePrintSettings()),
		'Exported SVG and PDF. colouring: the colours of the 3D colouring view; seen from the inside, they are printed on the back of the sheets');
	tip(folder.add(state, 'bleed', 0, 10, 0.5).name('back expansion'),
		'mm: the colours printed on the back go this far over the outline of their faces, as printing on both sides is not exact');
	tip(folder.add(state, 'duplexFlip', FLIP_MODES).name('print flipped on'),
		'Edge on which the printer turns the sheets (print dialog), for the colours on the back; long edge: the usual default');
	tip(folder.add(state, 'pageFormat', PAGE_FORMATS).name('paper').onChange(updatePages), 'fit: one page the size of the drawing');
	folder.add(state, 'pageOrientation', ['portrait', 'landscape']).name('orientation').onChange(updatePages);
	tip(folder.add(state, 'pageMargin', 0, 30, 1).name('margin').onFinishChange(updatePages), 'mm, unprinted border of each page');
	folder.add(state, 'showPages').name('show page grid').onChange(updatePages);

	return () => {
		const size = extent();
		['x', 'y', 'z'].forEach((axis, i) => {
			ui[axis] = size ? size[axis] * state.scale : 0;
			enable(sizes[i], size?.[axis] > 0); // a flat mesh has no size along one axis
		});
	};
}

function svgFolder(folder, app) {
	const state = app.state;
	const redraw = () => app.updateSvg();
	button(folder, 'Save 3D SVG', () => app.savePicture(), 'Adds this view to the booklet: on its selected page, or on the first empty one');
	button(folder, 'Send to cover page', () => app.sendToCover(), 'Adds this view to the cover page, between the title and the logo');
	tip(folder.add(state, 'svgShading', SVG3D_SHADING).name('shading').onChange(redraw),
		'color: the patch colors; grey; colouring: the printed colours of the 3D colouring view (the inside stays white)');
	folder.add(state, 'svgEdges', SVG3D_EDGES).name('edges').onChange(redraw);
	tip(folder.add(state, 'svgGroupExplode', 0, 2, 0.01).name('group distance').onChange(redraw), 'Offset of the exploded groups, as a fraction of the mesh size');
	tip(folder.add(state, 'svgExplode', 0, 1, 0.01).name('patch distance').onChange(redraw), 'Spread of the exploded patches around the center of their group, as a fraction of the mesh size');
	tip(folder.add(state, 'svgShowRest').name('show other faces').onChange(redraw), 'Faces in no patch, in light grey');
	tip(folder.add(state, 'svgWholeMesh').name('whole mesh').onChange(redraw), 'The assembled mesh with thick edges, whatever is hidden or exploded');
	tip(folder.add(state, 'svgLabels', CALLOUT_MODES).name('patch numbers').onChange(redraw), 'Merged: attached patches share their numbers, and a group with no exploded patch only has its name');
	tip(folder.add(state, 'svgLabelSize', 6, 40, 1).name('number size').onChange(redraw), 'px');
	button(folder, 'Use 3D viewpoint', () => app.copyViewpoint(), 'Looks at the mesh as the 3D view does');
}

function bookletFolder(folder, app) {
	// the booklet is replaced when a project is loaded
	const setting = (key, field = key) => ({ get: () => app.booklet[key], set: value => app.setBooklet(field, value), enumerable: true });
	const ui = Object.defineProperties({}, {
		title: setting('title', 'ownTitle'), pages: setting('pages'), margin: setting('margin'), numbers: setting('numbers'), flip: setting('flip'),
	});
	tip(folder.add(ui, 'title').name('title'), 'On the cover');
	tip(folder.add(ui, 'pages', 4, MAX_PAGES, 4).name('pages'), 'Covers included: 4 per A4 sheet. Pages are added when needed.');
	tip(folder.add(ui, 'margin', 0, 30, 1).name('margin'), 'mm; pictures going over it are outlined in red');
	folder.add(ui, 'numbers').name('page numbers');
	tip(folder.add(ui, 'flip', FLIP_MODES).name('print flipped on'), 'As set in the print dialog, for both sides printing. Short edge: the usual choice for a booklet.');
	button(folder, 'Export PDF to read on screen', () => app.exportBooklet(false), 'The pages in order, one per PDF page');
	button(folder, 'Export PDF to print', () => app.exportBooklet(true), 'A4 sheets to print on both sides at 100 %, stack and fold: the pages are in printing order');

	const picture = { labelSize: 15 };
	const labelSize = tip(folder.add(picture, 'labelSize', 6, 40, 1).name('number size').onChange(size => app.setPictureLabelSize(size)), 'px (1/96 inch), selected pictures');
	const show = button(folder, 'Show picture in 3D (SVG)', () => app.restorePicture(), 'Goes back to the view of the selected picture');
	const remove = button(folder, 'Delete pictures', () => app.deletePictures(), 'The selected ones (Delete key); those about cutting, folding and gluing always stay');
	const arrange = button(folder, 'Arrange page', () => app.arrangePage(), 'Shares the selected page evenly between its pictures');

	return () => {
		const selected = app.selectedPictures, views = selected.filter(p => p.view);
		if (views.length) picture.labelSize = views[0].view.labelSize;
		enable(labelSize, views.length > 0);
		enable(show, selected.length === 1 && views.length === 1);
		enable(remove, views.length > 0);
		enable(arrange, selected.length > 0 || app.viewBooklet.page !== null);
	};
}

function coverFolder(folder, app) {
	// the cover page is replaced when a project is loaded
	const setting = (key, field = key) => ({ get: () => app.cover[key], set: value => app.setCover(field, value), enumerable: true });
	const ui = Object.defineProperties({}, {
		title: setting('title', 'ownTitle'), format: setting('format'), orientation: setting('orientation'), margin: setting('margin'),
	});
	tip(folder.add(ui, 'title').name('title'), 'At the top; empty: the name of the project');
	folder.add(ui, 'format', Object.keys(COVER_FORMATS)).name('paper');
	folder.add(ui, 'orientation', ['portrait', 'landscape']).name('orientation');
	tip(folder.add(ui, 'margin', 0, 30, 1).name('margin'), 'mm; pictures going over it are outlined in red');
	button(folder, 'Export cover PDF', () => app.exportCover(true), 'One page at the paper size, to print at 100 %');
	button(folder, 'Export cover SVG', () => app.exportCover(false), 'In millimetres');

	const picture = { labelSize: 15 };
	const labelSize = tip(folder.add(picture, 'labelSize', 6, 40, 1).name('number size').onChange(size => app.setPictureLabelSize(size)), 'px (1/96 inch), selected pictures');
	const show = button(folder, 'Show picture in 3D (SVG)', () => app.restorePicture(), 'Goes back to the view of the selected picture');
	const remove = button(folder, 'Delete pictures', () => app.deletePictures(), 'The selected ones (Delete key)');
	const arrange = button(folder, 'Arrange page', () => app.arrangePage(), 'Shares the page evenly between its pictures');

	return () => {
		const selected = app.selectedPictures;
		if (selected.length) picture.labelSize = selected[0].view.labelSize;
		enable(labelSize, selected.length > 0);
		enable(show, selected.length === 1);
		enable(remove, selected.length > 0);
		enable(arrange, app.cover.pictures.length > 0);
	};
}

// ---------- dat.gui helpers ----------

/// row (li) of a controller
const row = ctrl => ctrl.domElement.closest('li');

function tip(ctrl, text) {
	row(ctrl).title = text;
	return ctrl;
}

function button(folder, name, action, text = '') {
	return tip(folder.add({ action }, 'action').name(name), text);
}

/// dims and locks a controller
function enable(ctrl, on) {
	row(ctrl).style.opacity = on ? 1 : 0.4;
	row(ctrl).style.pointerEvents = on ? '' : 'none';
}

function updateDisplay(folder) {
	folder.__controllers.forEach(c => c.updateDisplay());
	Object.values(folder.__folders).forEach(updateDisplay);
}

/// dropdown whose choices change: dat.gui can only do so by replacing the controller (done when they differ)
function dropdown(folder, object, key, name, onChange, text = '') {
	let choices = null;
	const setup = ctrl => tip(ctrl.name(name).onChange(onChange), text);
	const result = {
		ctrl: setup(folder.add(object, key, [])),
		setOptions(options) {
			const next = JSON.stringify(options);
			if (next === choices) return;
			choices = next;
			// dat.gui writes the names as HTML
			result.ctrl = setup(result.ctrl.options(Object.fromEntries(Object.entries(options).map(([name, value]) => [escapeXml(name), value]))));
		},
	};
	return result;
}
