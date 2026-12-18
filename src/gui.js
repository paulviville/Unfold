import { LABEL_ANCHORS, WHITE } from './patchGraph.js';
import { FILL_MODES } from './printLayout.js';
import { PAGE_FORMATS } from './pdfExport.js';
import { SIDES, edgeKey, edgeLabelSettings, patchLabelSize } from './unfold.js';
import { SVG3D_SHADING, SVG3D_EDGES } from './viewSvg3d.js';
import { CALLOUT_MODES } from './callouts.js';
import { FLIP_MODES, MAX_PAGES } from './booklet.js';
import { COVER_FORMATS } from './cover.js';
import { Panel, h } from './ui.js';

/**
 * The interface around the views: the top bar (files, exports, view tabs)
 * and the sidebar, whose sections are those of the views on screen.
 *
 * Controls read and write the app through its methods; a setting of the
 * state goes through app.set(key, value), which redraws what it changes.
 * app.changed() calls refresh(), which brings everything up to date.
 */
export function createGui(app) {
	const refreshTop = topBar(app);
	const sidebar = document.getElementById('sidebar');
	const refreshHead = stepHead(app, sidebar);
	const panel = new Panel(sidebar);
	for (const build of [patchSection, groupSection, editSection, rotationSection,
		arrangeSection, sizeSection, paperSection, printSection, numbersSection,
		svgSection, bookletSection, coverSection, pictureSection])
		build(panel, app);

	const gui = {
		refresh() {
			refreshTop();
			refreshHead();
			panel.refresh();
		},
		toggleSidebar(open = sidebar.hidden) {
			sidebar.hidden = !open;
			gui.refresh();
		},
	};
	gui.refresh();
	return gui;
}

/// binding of a setting of the state (see App.set)
const setting = (app, key) => ({ get: () => app.state[key], set: value => app.set(key, value) });

const ORIENTATIONS = ['portrait', 'landscape'];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : word.endsWith('ch') ? 'es' : 's'}`;

// ---------- top bar ----------

/// exports, by document: [title, [[label, action, description]]]
const EXPORTS = app => [
	['2D pattern', [
		['PDF', () => app.exportPdf(), 'At 1:1, on the pages of the 2D view'],
		['SVG', () => app.exportSvg(), 'In millimetres'],
	]],
	['3D (SVG) view', [
		['SVG image', () => app.exportSvg3D(), 'What the 3D (SVG) view shows'],
	]],
	['Booklet', [
		['PDF to print', () => app.exportBooklet(true), 'A4 sheets in printing order: both sides at 100 %, stack and fold'],
		['PDF to read on screen', () => app.exportBooklet(false), 'The pages in order'],
	]],
	['Cover page', [
		['PDF', () => app.exportCover(true), 'One page at its paper size, to print at 100 %'],
		['SVG', () => app.exportCover(false), 'In millimetres'],
	]],
];

// ---------- sidebar: what the view is for, and its exports ----------

const SAVE = app => [['Save project', () => app.saveProject(), 'An .off file, readable as a plain mesh']];

/// for each view: [title, explanation, exports [[label, action, description]]]
const STEPS = app => ({
	'3D': ['Cut the mesh into patches', 'Click faces to grow patches; each patch becomes one piece of paper.', SAVE(app)],
	paint: ['Colour the patches', 'Printed colours, for the faces of the pattern and the colouring pictures.', SAVE(app)],
	'2D': ['Lay out the pattern', 'Size the model, arrange the patches on the pages, then print the pattern.', [
		['Pattern PDF', () => app.exportPdf(), 'At 1:1, on the pages of the 2D view'],
		['SVG', () => app.exportSvg(), 'In millimetres'],
	]],
	svg: ['Draw the assembly pictures', 'Turn and explode the model, then add the view to the booklet or the cover page.', [
		['SVG image', () => app.exportSvg3D(), 'What the 3D (SVG) view shows'],
	]],
	booklet: ['Assemble the booklet', 'Instructions in pages: place and size the pictures, then print it as a booklet.', [
		['PDF to print', () => app.exportBooklet(true), 'A4 sheets in printing order: both sides at 100 %, stack and fold'],
		['PDF to read', () => app.exportBooklet(false), 'The pages in order, for a screen'],
	]],
	cover: ['Make the cover page', 'One page with the title and the pictures of the model.', [
		['PDF', () => app.exportCover(true), 'One page at its paper size, to print at 100 %'],
		['SVG', () => app.exportCover(false), 'In millimetres'],
	]],
});

/// header of the sidebar: the current view, what it is for, its exports (the first one first)
function stepHead(app, sidebar) {
	const steps = STEPS(app);
	const title = h('h2'), text = h('p'), exports = h('div', { className: 'exports' });
	sidebar.append(h('header', { className: 'step-head' }, title, text, exports));
	let shown = null;
	return () => {
		const view = app.state.view;
		if (view === shown) return;
		shown = view;
		const [name, about, list] = steps[view];
		title.textContent = name;
		text.textContent = about;
		exports.replaceChildren(...list.map(([label, action, tip], i) =>
			Object.assign(button(label, action, tip), { className: i === 0 ? 'primary' : '' })));
	};
}

/// returns the function bringing the top bar up to date
function topBar(app) {
	const bar = document.getElementById('topbar');

	// files
	const examples = h('select', { title: 'Loads an example mesh, replacing the current project' },
		h('option', { textContent: 'Examples…', value: '' }),
		...Object.keys(app.presets).map(name => h('option', { textContent: name, value: name })));
	examples.addEventListener('change', () => {
		examples.blur();
		app.loadPreset(examples.value);
		app.changed(); // back to the loaded one if cancelled
	});
	const open = button('Open…', () => app.openFile(), 'Open a mesh (.off, .obj, .ply, .stl) or a saved project (.off)');
	const save = button('Save', () => app.saveProject(), 'Save the project as an .off file, readable as a plain mesh');

	// views
	const tabs = Object.entries(app.views).map(([view, name]) => {
		const tab = button(name, () => app.setView(view), 'Tab: next view');
		tab.className = 'tab';
		return { view, tab };
	});
	const split = tool('Side by side', () => app.toggleSplit(), 'V: shows the companion view beside this one');
	const sidebarButton = tool('Sidebar', () => app.gui.toggleSidebar(), 'H: hides or shows the sidebar');

	bar.append(
		h('span', { className: 'brand' }, h('img', { src: 'logo.svg', alt: '' }), h('b', { textContent: 'Unfold' })),
		h('span', { className: 'files' }, open, save, menu('Export', EXPORTS(app)), examples),
		h('nav', { className: 'tabs' }, ...tabs.map(t => t.tab), split),
		h('span', { className: 'tools' },
			tool('Frame', () => app.frame(), 'F: centers the views on their content'),
			sidebarButton));

	return () => {
		const { view, split: on } = app.state;
		tabs.forEach(t => t.tab.setAttribute('aria-current', t.view === view ? 'page' : 'false'));
		const other = app.companion(view);
		split.disabled = !other;
		split.setAttribute('aria-pressed', !!other && on);
		split.textContent = other ? `+ ${app.views[other]}` : 'Side by side';
		examples.value = app.state.preset;
		sidebarButton.setAttribute('aria-pressed', !document.getElementById('sidebar').hidden);
	};
}

function button(label, action, tip = '') {
	const b = h('button', { type: 'button', textContent: label, title: tip });
	b.addEventListener('click', () => { b.blur(); action(); }); // Space stays a shortcut
	return b;
}

const tool = (label, action, tip) => Object.assign(button(label, action, tip), { className: 'tool' });

/// button opening a list of actions, in groups: [[title, [[label, action, description]]]]
function menu(label, groups) {
	const list = h('div', { className: 'menu', hidden: true });
	const close = () => { list.hidden = true; };
	for (const [title, items] of groups) {
		list.append(h('div', { className: 'menu-title', textContent: title }));
		for (const [name, action, text] of items) {
			const item = h('button', { type: 'button', className: 'menu-item' },
				h('span', { textContent: name }), h('small', { textContent: text }));
			item.addEventListener('click', () => { close(); item.blur(); action(); });
			list.append(item);
		}
	}
	const wrap = h('span', { className: 'menu-wrap' }, button(label + ' ▾', () => { list.hidden = !list.hidden; }), list);
	document.addEventListener('pointerdown', e => { if (!wrap.contains(e.target)) close(); });
	// an open menu takes Escape (otherwise a shortcut: deselects)
	document.addEventListener('keydown', e => {
		if (e.key === 'Escape' && !list.hidden) {
			close();
			e.stopPropagation();
		}
	});
	return wrap;
}

// ---------- sidebar: patches ----------

const groupOptions = graph => graph.groups.map(g => [`${graph.groupLabel(g.id)} (${graph.groupPatches(g.id).length})`, g.id]);

/// selected patch; in the colouring view, its printed colour
function patchSection(panel, app) {
	const graph = () => app.graph;
	const patch = () => app.selectedPatch;
	const has = () => !!app.selectedPatch;
	const paint = () => app.showPaint;
	const s = panel.section('Patch', {
		visible: () => app.show3DPane || app.show2D,
		badge: () => plural(graph().patches.length, 'patch'),
	});
	// patches listed group by group
	s.select('Selected', {
		options: () => [['—', null], ...graph().groups.flatMap(g => graph().groupPatches(g.id)).map(p => [graph().patchLabel(p.id), p.id])],
		get: () => app.state.selected,
		set: id => app.selectPatch(id),
		tip: 'Click a patch in a view to select it; Ctrl + click to select several',
	});
	s.note(() => app.selection.size > 1 ? `${app.selection.size} patches selected` : '');
	s.select('Group', {
		options: () => groupOptions(graph()),
		get: () => patch()?.group,
		set: id => app.setSelectedPatchGroup(id),
		enabled: has,
		tip: 'Moves the selected patch to another group',
	});
	s.color('Colour', {
		get: () => patch()?.color,
		set: c => app.setPatchColor(app.state.selected, c),
		enabled: has, visible: () => !paint(),
		tip: 'Colour of the patch on screen (not printed)',
	});
	s.color('Printed', {
		get: () => patch()?.paint ?? WHITE,
		set: c => app.setPaint(c),
		enabled: has, visible: paint,
		tip: 'Of the selected patches. Hold G and click a patch to give it this colour.',
	});
	s.buttons([
		{ label: 'Random colour', action: () => app.randomPatchColor(), enabled: has, visible: () => !paint() },
		{ label: 'White', action: () => app.setPaint(WHITE), enabled: has, visible: paint, tip: 'The selected patches go back to white' },
		{ label: 'Apply to all', action: () => app.paintAll(), enabled: has, visible: paint, tip: 'Every patch takes the colour of the selected one' },
	]);
	s.buttons([
		{ label: 'Delete patch', action: () => app.deletePatch(), enabled: has, kind: 'danger' },
		{ label: 'Delete all', action: () => app.deleteAllPatches(), enabled: () => graph().patches.length > 0, kind: 'danger' },
	]);
}

function groupSection(panel, app) {
	const graph = () => app.graph;
	const s = panel.section('Groups', {
		visible: () => app.show3DPane || app.show2D || app.showSvg,
		badge: () => plural(graph().groups.length, 'group'),
	});
	s.select('Active', {
		options: () => groupOptions(graph()),
		get: () => graph().activeGroup,
		set: id => app.setActiveGroup(id),
		tip: 'New patches go to this group. Hold G and click a patch, in any view, to move it here.',
	});
	let renamed = null; // group active when typing started: a click on a patch may select another one
	s.text('Name', {
		get: () => graph().groupLabel(graph().activeGroup),
		focus: () => { renamed = graph().activeGroup; },
		set: name => {
			app.renameGroup(renamed ?? graph().activeGroup, name);
			renamed = null;
		},
		tip: 'Renames the active group; empty: back to its letter',
	});
	s.buttons([
		{ label: 'New group', action: () => app.newGroup(), tip: 'Takes the selected patch' },
		{ label: 'Delete group', action: () => app.deleteGroup(), kind: 'danger', enabled: () => graph().groups.length > 1, tip: 'Its patches move to another group' },
	]);
}

// ---------- sidebar: 3D ----------

function editSection(panel, app) {
	const s = panel.section('3D editing', { visible: () => app.show3D });
	s.segmented('Click', {
		...setting(app, 'editMode'), options: ['Add', 'Delete', 'Select'],
		tip: 'Keys A, D, S; Shift + click deletes in any mode',
	});
	s.toggle('Skeleton', { ...setting(app, 'showSkeleton'), tip: 'Lines joining the faces of each patch' });
}

function rotationSection(panel, app) {
	const s = panel.section('Object rotation', { visible: () => app.show3DPane, open: false });
	s.vector('Angles', {
		get: axis => app.state.rotation[axis],
		set: (axis, deg) => app.setRotation({ [axis]: deg }),
		unit: '°', digits: 1,
		tip: 'Degrees around the X, Y and Z axes',
	});
	s.toggle('Gizmo', { ...setting(app, 'rotateGizmo'), tip: 'Rings to drag in the 3D view; or hold Space' });
	s.buttons([{ label: 'Reset rotation', action: () => app.setRotation({ x: 0, y: 0, z: 0 }) }]);
}

// ---------- sidebar: 2D ----------

function arrangeSection(panel, app) {
	const s = panel.section('Arrange', { visible: () => app.show2D });
	s.segmented('Drag', {
		...setting(app, 'transformMode'), options: { Move: 'translate', Rotate: 'rotate' },
		tip: 'Keys T, R. Rotate: around the center of the selected patches, Shift for steps of 15°',
	});
	s.buttons([
		{ label: 'On pages', action: () => app.arrangeOnPages(), kind: 'primary', tip: 'Packs the patches so that none crosses a page border' },
		{ label: 'In rows', action: () => app.autoArrange(), tip: 'Ignores the pages' },
	]);
	s.toggle('Numbers', { ...setting(app, 'showLabels'), tip: 'Edge and patch numbers in the 2D view (always exported)' });
}

function sizeSection(panel, app) {
	const s = panel.section('Size', { visible: () => app.show2D });
	s.number('Scale', { ...setting(app, 'scale'), min: 1e-6, unit: 'mm / unit', digits: 3, tip: 'Millimetres per mesh unit' });
	s.vector('Mesh', {
		get: axis => app.printSize()?.[axis] ?? 0,
		set: (axis, mm) => app.setPrintSize(axis, mm),
		enabledAxis: axis => app.printSize()?.[axis] > 0, // a flat mesh has no size along one axis
		min: 0, unit: 'mm', digits: 1,
		tip: 'Bounding box of the mesh, in mm; proportions are kept: the scale follows',
	});
	s.slider('Flaps', { ...setting(app, 'flapHeight'), min: 0, max: 30, step: 0.5, hardMin: 0, unit: 'mm', live: false, tip: 'Height of the glue flaps' });
}

function paperSection(panel, app) {
	const s = panel.section('Paper', { visible: () => app.show2D });
	s.select('Format', { ...setting(app, 'pageFormat'), options: PAGE_FORMATS, tip: 'fit: one page the size of the drawing' });
	const tiled = () => app.state.pageFormat !== 'fit';
	s.segmented('Orientation', { ...setting(app, 'pageOrientation'), options: ORIENTATIONS, enabled: tiled });
	s.slider('Margin', { ...setting(app, 'pageMargin'), min: 0, max: 30, step: 1, hardMin: 0, unit: 'mm', live: false, enabled: tiled, tip: 'Unprinted border of each page' });
	s.toggle('Page grid', { ...setting(app, 'showPages'), enabled: tiled, tip: 'Patches crossing a page border are outlined in red' });
}

function printSection(panel, app) {
	const s = panel.section('Printing', { visible: () => app.show2D });
	s.segmented('Seen from', {
		...setting(app, 'side'), options: SIDES,
		tip: 'Side of the patches that is printed. inside: mirrored, so that the lines and numbers are hidden once assembled',
	});
	s.segmented('Faces', {
		...setting(app, 'fill'), options: FILL_MODES,
		tip: 'colouring: the printed colours of the patches (Colouring view); seen from the inside, they go on the back of the sheets',
	});
	// the colours go on the back of the sheets
	const back = s.sub('Back of the sheets', { visible: () => app.state.fill === 'colouring' && app.state.side === 'inside' });
	back.slider('Expansion', {
		...setting(app, 'bleed'), min: 0, max: 10, step: 0.5, hardMin: 0, unit: 'mm',
		tip: 'The colours on the back go this far over the outline of their faces, as printing on both sides is not exact',
	});
	back.segmented('Flipped on', {
		...setting(app, 'duplexFlip'), options: FLIP_MODES,
		tip: 'Edge on which the printer turns the sheets (print dialog); long edge: the usual default',
	});
}

/// edge and patch numbers of the selected patch (effective values)
function numbersSection(panel, app) {
	const state = app.state;
	const patch = () => app.selectedPatch;
	const has = () => !!app.selectedPatch;
	let cuts = [], cut = null; // numbered cut sides of the selected patch, the selected one
	const s = panel.section('Numbers', {
		visible: () => app.show2D, open: false,
		prepare: () => {
			cuts = (patch() && app.view2D.layouts?.get(patch().id)?.cuts || []).filter(c => c.number).sort((a, b) => a.number - b.number);
			cut = cuts.find(c => edgeKey(c.f, c.e) === state.selectedEdge) ?? null;
		},
	});
	s.slider('Default size', {
		...setting(app, 'fontSize'), min: 1, max: 20, step: 0.1, hardMin: 0.1, unit: 'mm', live: false,
		tip: 'Of the numbers of the patches without a size of their own',
	});
	s.note(() => has() ? '' : 'Select a patch to place its numbers');

	const edge = s.sub('Edge numbers', { enabled: has });
	edge.select('Edge', {
		options: () => [['all', null], ...cuts.map(c => {
			// an edge cut inside the patch is numbered on both of its sides
			const twice = cuts.filter(o => o.number === c.number).length > 1;
			return [twice ? `${c.number} (face ${c.f})` : String(c.number), edgeKey(c.f, c.e)];
		})],
		get: () => cut ? state.selectedEdge : null,
		set: key => app.selectEdge(key),
		tip: 'Every number of the selected patch, or a single one (Alt + click its edge in the 2D view)',
	});
	const edgeValue = (field, label, opts) => edge.slider(label, {
		get: () => has() ? edgeLabelSettings(patch(), cut, state.fontSize)[field] : 0,
		set: value => app.setEdgeLabel(cut ? state.selectedEdge : null, field, value),
		step: 0.1, unit: 'mm', live: false, ...opts,
	});
	edgeValue('size', 'Size', { min: 0.5, max: 30, hardMin: 0.1 });
	edgeValue('along', 'Shift', { min: -50, max: 50, tip: 'Along the edge' });
	edgeValue('away', 'Gap', { min: -20, max: 20, tip: 'From the edge' });
	edge.buttons([{
		label: 'Use patch settings', action: () => app.resetEdgeLabel(),
		enabled: () => !!cut && !!patch().edgeLabels[state.selectedEdge],
		tip: 'The single edge number follows the others again',
	}]);

	const number = s.sub('Patch number', { enabled: has });
	const labels = () => patch()?.labels ?? {};
	number.slider('Size', {
		get: () => has() ? patchLabelSize(patch(), state.fontSize) : 0,
		set: v => app.setPatchLabel('patchSize', v),
		min: 0.5, max: 60, step: 0.1, hardMin: 0.1, unit: 'mm', live: false,
	});
	number.select('Position', {
		options: LABEL_ANCHORS, get: () => labels().anchor, set: v => app.setPatchLabel('anchor', v),
		tip: 'center: on the root face; otherwise outside a corner of the patch',
	});
	number.vector('Offset', {
		axes: ['x', 'y'],
		get: axis => labels()['d' + axis] ?? 0,
		set: (axis, v) => app.setPatchLabel('d' + axis, v),
		unit: 'mm', digits: 1, tip: 'To the right, upwards',
	});

	s.buttons([
		{ label: 'Apply to all patches', action: () => app.copyLabelsToAll(), enabled: has, tip: 'Settings of the selected patch, except those of single edges' },
		{ label: 'Reset', action: () => app.resetPatchLabels(), enabled: has, tip: 'All numbers of the selected patch go back to the defaults' },
	]);
}

// ---------- sidebar: 3D (SVG), booklet and cover page ----------

function svgSection(panel, app) {
	const s = panel.section('3D (SVG) view', { visible: () => app.showSvg });
	s.buttons([
		{ label: 'Add to booklet', action: () => app.savePicture(), kind: 'primary', tip: 'On the selected page of the booklet, or on the first empty one' },
		{ label: 'Add to cover', action: () => app.sendToCover(), kind: 'primary', tip: 'Between the title and the logo of the cover page' },
	]);
	s.buttons([{ label: 'Use 3D viewpoint', action: () => app.copyViewpoint(), tip: 'Looks at the mesh as the 3D view does' }]);

	const style = s.sub('Style');
	style.segmented('Shading', {
		...setting(app, 'svgShading'), options: SVG3D_SHADING,
		tip: 'color: the patch colours; grey; colouring: the printed colours (the inside stays white)',
	});
	style.segmented('Edges', { ...setting(app, 'svgEdges'), options: SVG3D_EDGES });
	style.toggle('Other faces', { ...setting(app, 'svgShowRest'), tip: 'Faces in no patch, in light grey' });
	style.toggle('Whole mesh', { ...setting(app, 'svgWholeMesh'), tip: 'The assembled mesh with thick edges, whatever is hidden or exploded' });

	const explode = s.sub('Explode', { enabled: () => !app.state.svgWholeMesh });
	explode.slider('Groups', { ...setting(app, 'svgGroupExplode'), min: 0, max: 2, step: 0.01, hardMin: 0, tip: 'Offset of the exploded groups, as a fraction of the mesh size' });
	explode.slider('Patches', { ...setting(app, 'svgExplode'), min: 0, max: 1, step: 0.01, hardMin: 0, tip: 'Spread of the exploded patches around the center of their group, as a fraction of the mesh size' });

	const numbers = s.sub('Patch numbers');
	numbers.select('Show', { ...setting(app, 'svgLabels'), options: CALLOUT_MODES, tip: 'Merged: attached patches share their numbers, and a group with no exploded patch only has its name' });
	numbers.slider('Size', { ...setting(app, 'svgLabelSize'), min: 6, max: 40, step: 1, hardMin: 1, unit: 'px', enabled: () => app.state.svgLabels !== 'none' });
}

/// binding of a property of the booklet or the cover page (both replaced when a project is loaded)
/// an empty title: the name of the project
const binder = (model, set) => key => ({
	get: () => model()[key],
	set: value => set(key, key === 'ownTitle' && !value.trim() ? null : value),
});

function bookletSection(panel, app) {
	const booklet = binder(() => app.booklet, (key, value) => app.setBooklet(key, value));
	const s = panel.section('Booklet', { visible: () => app.showBooklet, badge: () => plural(app.booklet.pages, 'page') });
	s.text('Title', { ...booklet('ownTitle'), placeholder: () => app.booklet.defaultTitle, tip: 'On the first page; empty: the name of the project' });
	s.number('Pages', { ...booklet('pages'), min: 4, max: MAX_PAGES, step: 4, tip: 'Covers included: 4 per A4 sheet. Pages are added when needed.' });
	s.slider('Margin', { ...booklet('margin'), min: 0, max: 30, step: 1, hardMin: 0, unit: 'mm', live: false, tip: 'Pictures going over it are outlined in red' });
	s.toggle('Page numbers', booklet('numbers'));
	s.segmented('Flipped on', { ...booklet('flip'), options: FLIP_MODES, tip: 'As set in the print dialog, for both sides printing. Short edge: the usual choice for a booklet.' });
}

function coverSection(panel, app) {
	const cover = binder(() => app.cover, (key, value) => app.setCover(key, value));
	const s = panel.section('Cover page', { visible: () => app.showCover });
	s.text('Title', { ...cover('ownTitle'), placeholder: () => app.cover.defaultTitle, tip: 'At the top; empty: the name of the project' });
	s.select('Paper', { ...cover('format'), options: Object.keys(COVER_FORMATS) });
	s.segmented('Orientation', { ...cover('orientation'), options: ORIENTATIONS });
	s.slider('Margin', { ...cover('margin'), min: 0, max: 30, step: 1, hardMin: 0, unit: 'mm', live: false, tip: 'Pictures going over it are outlined in red' });
}

/// selected pictures of the booklet or of the cover page, the one on screen
function pictureSection(panel, app) {
	const selected = () => app.selectedPictures;
	const views = () => selected().filter(p => p.view); // not the cutting, folding and gluing guides
	const s = panel.section('Pictures', {
		visible: () => app.showBooklet || app.showCover,
		badge: () => selected().length ? `${selected().length} selected` : '',
	});
	s.note(() => selected().length ? '' : 'Click a picture to select it; Ctrl + click for several');
	s.slider('Number size', {
		get: () => views()[0]?.view.labelSize ?? 15,
		set: size => app.setPictureLabelSize(size),
		min: 6, max: 40, step: 1, hardMin: 1, unit: 'px',
		enabled: () => views().length > 0, tip: 'Of the patch numbers of the selected pictures (1 px = 1/96 inch)',
	});
	s.buttons([
		{ label: 'Show in 3D (SVG)', action: () => app.restorePicture(), enabled: () => selected().length === 1 && views().length === 1, tip: 'Goes back to the view of the selected picture' },
		{ label: 'Arrange page', action: () => app.arrangePage(), tip: 'Shares the page evenly between its pictures',
			enabled: () => selected().length > 0 || app.pictures.view.page !== null || (app.showCover && app.cover.pictures.length > 0) },
	]);
	s.buttons([{ label: 'Delete', action: () => app.deletePictures(), kind: 'danger', enabled: () => views().length > 0, tip: 'The selected pictures (Delete key); those about cutting, folding and gluing always stay' }]);
}
