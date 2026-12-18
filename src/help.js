/**
 * Help shown over the views: one line for the current mode, and the list of
 * all shortcuts (? key or button).
 */

/// line of each 3D edit mode, then of the other views
const HINTS = {
	Add: 'Add: click a grey face to start a patch, or an edge next to a patch to extend it',
	Delete: 'Delete: click a face to remove it and all its children (a root removes the whole patch)',
	Select: 'Select: click a face to select its patch, Ctrl + click to select several',
	paint: 'Click a patch to select it and set its colour in the sidebar; hold G and click a patch to give it the same colour',
	'2D': 'Drag a patch to move it; Ctrl + click or Shift + drag to select several',
	svg: 'Click a patch to explode or attach it; the sidebar adds this view to the booklet or the cover page',
	booklet: 'Drag a picture to move it, its corners to resize it; Ctrl + click to select several',
	cover: 'Drag a picture to move it, its corners to resize it; Ctrl + click to select several',
};

const SHORTCUTS = {
	'All views': [
		['Tab, Shift + Tab', 'next, previous view'],
		['V', 'side by side: 3D or Colouring and 2D, 3D (SVG) and booklet or cover page'],
		['F', 'frame all'],
		['G + click a patch', 'move it to the selected group (colouring: copy the colour)'],
		['right drag, wheel', 'pan, zoom'],
		['H', 'hide / show the sidebar'],
		['?', 'show / hide this list'],
	],
	'3D': [
		['A, D, S', 'Add, Delete, Select mode'],
		['Shift + click', 'delete, in any mode'],
		['hold Space', 'rotation gizmo of the object'],
		['drag', 'turn the view'],
		['click an axis (corner gizmo)', 'look along it'],
	],
	Colouring: [
		['click a patch', 'select it (Ctrl: several), to set its colour'],
		['G + click a patch', 'give it the colour of the selected patch'],
		['hold Space', 'rotation gizmo of the object'],
	],
	'2D': [
		['drag a patch', 'move the selected patches (R: turn them, Shift for 15° steps)'],
		['T, R', 'drag translates, rotates'],
		['Ctrl + click a patch', 'add it to the selection, or remove it'],
		['Shift + drag', 'select the patches in a rectangle'],
		['Esc', 'deselect'],
		['Shift + click a cut edge', 'move its flap to the other side'],
		['Alt + click an edge', 'select its number, to place it'],
		['drag', 'pan'],
	],
	'3D (SVG)': [
		['click a patch', 'explode / attach it (with Shift: its group)'],
		['Ctrl + click a patch', 'hide it (with Shift: its group)'],
		['drag', 'turn the view'],
		['click an axis (corner gizmo)', 'look along it'],
	],
	Booklet: [
		['drag a picture', 'move it, on its page or to another one'],
		['Ctrl + click a picture', 'add it to the selection, or remove it (or Shift)'],
		['Shift + drag the background', 'select the pictures in a rectangle'],
		['drag a selected picture', 'move all the selected ones'],
		['drag a corner', 'resize the selected picture'],
		['Delete', 'delete the selected pictures'],
		['click a page', 'select it: new pictures go there'],
		['Esc', 'deselect'],
		['drag the background', 'pan'],
	],
	'Cover page': [
		['drag a picture, a corner', 'move it, resize it'],
		['Delete', 'delete the selected pictures'],
		['Esc', 'deselect'],
	],
};

export class Help {
	constructor() {
		this.hint = document.querySelector('#hint span');
		this.panel = document.getElementById('shortcuts');
		this.panel.innerHTML = '<table>' + Object.entries(SHORTCUTS).map(([view, rows]) =>
			`<tr><th colspan="2">${view}</th></tr>` + rows.map(([keys, action]) => `<tr><td>${keys}</td><td>${action}</td></tr>`).join('')).join('') + '</table>';
		const button = document.querySelector('#hint button');
		button.addEventListener('click', () => {
			this.toggle();
			button.blur(); // Space stays a shortcut
		});
	}

	get open() { return !this.panel.hidden; }
	toggle(open = !this.open) { this.panel.hidden = !open; }

	/// view: see VIEWS (3D: the line of the edit mode)
	update(view, editMode) {
		this.hint.textContent = HINTS[view] ?? HINTS[editMode];
	}
}
