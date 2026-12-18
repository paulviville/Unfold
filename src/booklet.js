import * as THREE from '../CMapJS/Libs/three.module.js';
import { patchStates, projectFaces, faceItems, drawingBox } from './viewSvg3d.js';
import { patchCallouts, calloutItems, calloutsColumn, calloutsSvg } from './callouts.js';
import { PRINT_FONT, textWidth, itemsSvg } from './drawing.js';
import { GUIDES, guideItems } from './guides.js';
import { logoItems } from './logo.js';

/**
 * Booklet of 3D (SVG) pictures: A5 pages, printed on both sides of A4 sheets
 * that are stacked and folded in the middle.
 *
 * Pages are numbered from 0 (the cover) to pages - 1 (the back cover); their
 * count is a multiple of 4. A picture is a saved view, drawn again from the
 * current patches, in a box of its page. The guides (guides.js) are pictures too,
 * on page 1 to begin with, that cannot be deleted. Units are millimetres, y down.
 */

/// half an A4 sheet
export const PAGE_W = 148.5, PAGE_H = 210;
export const MIN_PICTURE = 15;
export const MAX_PAGES = 200;
/// page of the cutting, folding and gluing guides, in a new booklet (page 1 is left for the first pictures)
const GUIDE_PAGE = 2;
/// name in the sidebar -> value
export const FLIP_MODES = { 'short edge': 'short', 'long edge': 'long' };

const GAP = 5;           // between the pictures arranged on a page
const TITLE_SIZE = 10;
const NUMBER_SIZE = 3.5;
const LOGO_SIZE = 40;    // on the back cover
/// size of the CSS pixels in which the pictures are drawn
export const MM_PER_PX = 25.4 / 96;

const clamp = (x, min, max) => Math.max(min, Math.min(max, x));

export class Booklet {
	constructor() {
		this.defaultTitle = ''; // name of the project
		this.ownTitle = null;   // null: the name of the project
		this.pages = 4;
		this.margin = 10;
		this.numbers = true;  // page numbers
		this.flip = 'short';  // side on which the printer turns the sheets
		this.pictures = [];   // {id, view or guide (its name), page, x, y, w, h}, the last ones in front
		this.nextId = 1;
	}

	get title() { return this.ownTitle ?? this.defaultTitle; }
	/// size of a page, mm
	get width() { return PAGE_W; }
	get height() { return PAGE_H; }
	getPicture(id) { return this.pictures.find(p => p.id === id); }
	onPage(page) { return this.pictures.filter(p => p.page === page); }
	pageName(page) { return page === 0 ? 'cover' : page === this.pages - 1 ? 'back cover' : String(page); }

	/// changes the number of pages, keeping those that hold pictures; the back cover stays the last page
	setPages(count) {
		const back = this.pages - 1;
		const lastInner = Math.max(0, ...this.pictures.map(p => p.page).filter(p => p < back));
		const pages = clamp(Math.ceil(Math.max(count || 0, lastInner + 2) / 4) * 4, 4, MAX_PAGES);
		this.onPage(back).forEach(p => { p.page = pages - 1; });
		this.pages = pages;
	}

	/// part of a page for the pictures: {x, y, w, h}
	area(page) {
		const m = this.margin;
		const top = page === 0 && this.title ? m + TITLE_SIZE * 1.5 : m;
		const bottom = page === this.pages - 1 ? m + LOGO_SIZE + GAP : m;
		return { x: m, y: top, w: this.width - 2 * m, h: this.height - top - bottom };
	}

	/// boxes sharing the area of a page between n pictures: in one column up to 3, else in two
	tiles(page, n) {
		const { x, y, w, h } = this.area(page);
		const cols = n > 3 ? 2 : 1, rows = Math.ceil(n / cols);
		const tw = (w - (cols - 1) * GAP) / cols, th = (h - (rows - 1) * GAP) / rows;
		return Array.from({ length: n }, (_, i) =>
			({ x: x + (i % cols) * (tw + GAP), y: y + Math.floor(i / cols) * (th + GAP), w: tw, h: th }));
	}

	/// shares a page evenly between its pictures
	arrange(page) {
		const pictures = this.onPage(page);
		this.tiles(page, pictures.length).forEach((box, i) => {
			Object.assign(pictures[i], box, { w: Math.max(box.w, MIN_PICTURE), h: Math.max(box.h, MIN_PICTURE) });
			this.keepInside(pictures[i]);
		});
	}

	isArranged(page) {
		const pictures = this.onPage(page);
		return this.tiles(page, pictures.length).every((box, i) =>
			['x', 'y', 'w', 'h'].every(k => Math.abs(box[k] - pictures[i][k]) < 0.05));
	}

	/// makes a change, after which the pages whose pictures were not placed by hand are arranged again
	rearranging(change) {
		const pages = [...new Set(this.pictures.map(p => p.page))].filter(p => this.isArranged(p));
		change();
		pages.forEach(p => this.arrange(p));
	}

	/**
	 * Adds a saved view on a page (null: the first empty one between the covers,
	 * adding pages if needed). It shares the page with pictures that were not
	 * placed by hand; otherwise it goes under them, or over them when there is no room.
	 */
	add(view, page = null) {
		if (page === null) {
			page = 1;
			while (page < this.pages - 1 && this.onPage(page).length) ++page;
			if (page === this.pages - 1) this.setPages(this.pages + 4);
			if (page === this.pages - 1) --page; // no more pages can be added
		}
		const picture = { id: this.nextId++, view, page };
		const others = this.onPage(page);
		const arranged = this.isArranged(page);
		const { x, y, w, h } = this.area(page);
		const top = Math.max(y, ...others.map(p => p.y + p.h + GAP));
		const room = y + h - top;
		Object.assign(picture, { x, w }, room >= 40 ? { y: top, h: room } : { y: y + h / 2, h: h / 2 });
		this.pictures.push(picture);
		if (arranged) this.arrange(page);
		return picture;
	}

	/// adds the missing guides on page GUIDE_PAGE; pictures that are already there go to the next page, with all the following ones
	addGuides() {
		const missing = GUIDES.filter(name => !this.pictures.some(p => p.guide === name));
		if (!missing.length) return;
		const page = GUIDE_PAGE;
		if (this.onPage(page).some(p => !p.guide)) {
			if (this.onPage(this.pages - 2).length) this.setPages(this.pages + 4);
			const back = this.pages - 1;
			if (!this.onPage(back - 1).length) this.pictures.forEach(p => { if (p.page >= page && p.page < back) ++p.page; });
		}
		this.pictures.push(...missing.map(guide => ({ id: this.nextId++, guide, page })));
		this.arrange(page);
	}

	/// deletes pictures, except the guides
	remove(ids) {
		this.rearranging(() => { this.pictures = this.pictures.filter(p => p.guide || !ids.includes(p.id)); });
	}

	/// brings a box back into its page
	keepInside(p) {
		p.w = clamp(p.w, MIN_PICTURE, this.width);
		p.h = clamp(p.h, MIN_PICTURE, this.height);
		p.x = clamp(p.x, 0, this.width - p.w);
		p.y = clamp(p.y, 0, this.height - p.h);
	}

	/// brings boxes back into their pages, those of a page together
	keepTogether(pictures) {
		for (const page of new Set(pictures.map(p => p.page))) {
			const list = pictures.filter(p => p.page === page);
			const shift = (pos, size, length) => {
				const min = Math.min(...list.map(p => p[pos])), max = Math.max(...list.map(p => p[pos] + p[size]));
				if (max - min > length) return;
				const d = clamp(min, 0, length - (max - min)) - min;
				list.forEach(p => { p[pos] += d; });
			};
			shift('x', 'w', this.width);
			shift('y', 'h', this.height);
			list.forEach(p => this.keepInside(p));
		}
	}

	/// true when a picture is partly in the margin, that some printers leave blank
	inMargin({ x, y, w, h }) {
		const m = this.margin - 0.01;
		return x < m || y < m || x + w > this.width - m || y + h > this.height - m;
	}

	/// title, number or logo of a page, as drawing items (mm, PRINT_FONT)
	pageItems(page) {
		const centered = (...args) => [this.centeredText(...args)];
		if (page === 0) return this.title ? centered(this.title, TITLE_SIZE, this.margin + TITLE_SIZE * 0.8, true, '#111') : [];
		if (page === this.pages - 1) return logoItems((this.width - LOGO_SIZE) / 2, this.height - this.margin - LOGO_SIZE, LOGO_SIZE);
		if (!this.numbers) return [];
		return centered(String(page), NUMBER_SIZE, this.height - Math.max(4, this.margin / 2 - NUMBER_SIZE * 0.35), false, '#555');
	}

	/// a line of text centered on the page, at most as wide as the space between the margins
	centeredText(text, size, y, bold, fill) {
		const w = textWidth(text, 100, PRINT_FONT, bold) / 100;
		size = Math.min(size, (this.width - 2 * this.margin) / (w || 1));
		return { type: 'text', x: (this.width - w * size) / 2, y, size, text, bold, fill };
	}

	/// pages of each printed side, left then right: the outermost sheet first, its front then its back
	printedSides() {
		const n = this.pages, sides = [];
		for (let i = 0; i < n / 2; i += 2) sides.push([n - 1 - i, i], [i + 1, n - 2 - i]);
		return sides;
	}
}

// ---------- pictures ----------

/// what the 3D (SVG) view shows: {...viewpoint, ...settings, shown, hidden, exploded, explodedGroups, highlighted, unlabelled (arrays of ids)}
export function recordView(graph, viewpoint, settings) {
	const states = Object.entries(patchStates(graph)).map(([key, ids]) => [key, [...ids]]);
	return { ...viewpoint, ...settings, ...Object.fromEntries(states) };
}

/**
 * Drawing of a picture, {view} or {guide}, fitted in a w x h px image. The labels of a view are on its left.
 * Only what was inside the 3D (SVG) pane is drawn. Lines and labels keep their size, whatever the scale.
 * @returns {faces: items, clip: [x, y, w, h] or null (nothing to cut), labels: items}
 */
export function pictureItems(graph, { view, guide }, w, h) {
	if (guide) return guideItems(guide, w, h);
	const size = graph.mesh.size;
	const camera = new THREE.PerspectiveCamera(45, view.width / view.height, size * 0.014, size * 140);
	camera.position.fromArray(view.camera);
	camera.quaternion.fromArray(view.camera, 3);
	const states = Object.fromEntries(['shown', 'hidden', 'exploded', 'explodedGroups', 'highlighted', 'unlabelled'].map(k => [k, new Set(view[k] ?? [])]));
	const faces = projectFaces(graph, camera, view.width, view.height, new THREE.Matrix4(),
		{ ...view, explode: view.explode * size, groupExplode: view.groupExplode * size }, states);

	// visible part
	const box = drawingBox(faces);
	const pane = [0, 0, view.width, view.height];
	const area = box.map((v, i) => (i < 2 ? Math.max(v, pane[i]) : Math.min(v, pane[i])));
	const [left, top, right, bottom] = area;
	if (!(right > left && bottom > top)) return { faces: [], clip: null, labels: [] };

	// the labels take at most half of the width
	const none = new Set();
	const callouts = view.labels === 'none' ? [] : patchCallouts(graph, faces, view.wholeMesh ? none : states.exploded,
		view.wholeMesh ? none : states.explodedGroups, view.labels, area, states.unlabelled);
	const options = { labelSize: view.labelSize, labelMargin: 0, font: PRINT_FONT };
	let column = calloutsColumn(callouts, h, options);
	if (column.width > w / 2) {
		options.labelSize = column.size * w / 2 / column.width;
		column = calloutsColumn(callouts, h, options);
	}

	const pad = 1.5; // half of the thickest line
	const scale = Math.max(0.001, Math.min((w - column.width - 2 * pad) / (right - left), (h - 2 * pad) / (bottom - top)));
	const x0 = (w + column.width - (right - left) * scale) / 2, y0 = (h - (bottom - top) * scale) / 2;
	const place = ([x, y]) => [x0 + (x - left) * scale, y0 + (y - top) * scale];
	const placed = faces.map(f => ({ ...f, screen: f.screen.map(place) }));
	const labels = callouts.map(c => {
		const [x, y] = place([c.x, c.y]);
		return { ...c, x, y };
	});
	// cut sides exactly, the others with room for their lines
	const [cx0, cy0, cx1, cy1] = [...place([left, top]), ...place([right, bottom])]
		.map((v, i) => (area[i] !== box[i] ? v : i < 2 ? v - pad : v + pad));
	return {
		faces: faceItems(placed, view),
		clip: area.some((v, i) => v !== box[i]) ? [cx0, cy0, cx1 - cx0, cy1 - cy0] : null,
		labels: calloutItems(labels, x0, h, options),
	};
}

/// SVG markup of a picture, in mm from its top left corner
export function pictureSvg(graph, p) {
	const { faces, clip, labels } = pictureItems(graph, p, p.w / MM_PER_PX, p.h / MM_PER_PX);
	const drawing = itemsSvg(faces);
	return `<g transform="scale(${MM_PER_PX})">` +
		(clip ? `<svg x="${clip[0]}" y="${clip[1]}" width="${clip[2]}" height="${clip[3]}" viewBox="${clip.join(' ')}">${drawing}</svg>` : drawing) +
		calloutsSvg(labels, PRINT_FONT) + '</g>';
}
