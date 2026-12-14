import * as THREE from '../CMapJS/Libs/three.module.js';
import { applyTransform, patchLabelSize, patchLabelPosition } from './unfold.js';

/**
 * Page grid used to print on standard paper.
 *
 * Coordinates are print millimetres (x right, y down; world (x, y) maps to
 * (x * scale, -y * scale)). The printable areas of the pages tile the plane
 * without gaps: cell (row, col) covers
 *   x in [col * pw, (col + 1) * pw],  y in [row * ph, (row + 1) * ph]
 * where pw, ph are the paper size minus the margins. Cell (0, 0) has its
 * top-left corner at the world origin.
 */
export const PAPER_SIZES = {
	A4: [210, 297],
	A3: [297, 420],
	A5: [148, 210],
	Letter: [215.9, 279.4],
	Legal: [215.9, 355.6],
};

/// null for 'fit' (no grid)
export function pageSpec({ pageFormat, pageOrientation, pageMargin }) {
	const paper = PAPER_SIZES[pageFormat];
	if (!paper) return null;
	const [w, h] = pageOrientation === 'landscape' ? [paper[1], paper[0]] : paper;
	const margin = Math.max(0, Math.min(pageMargin, Math.min(w, h) / 2 - 1));
	return { format: pageFormat, paperW: w, paperH: h, margin, pw: w - 2 * margin, ph: h - 2 * margin };
}

const EPS = 1e-6;

export function cellRange(box, spec) {
	return {
		c0: Math.floor(box.min.x / spec.pw + EPS), c1: Math.floor(box.max.x / spec.pw - EPS),
		r0: Math.floor(box.min.y / spec.ph + EPS), r1: Math.floor(box.max.y / spec.ph - EPS),
	};
}

/// true when the box spans several pages
export function crossesPages(box, spec) {
	const { c0, c1, r0, r1 } = cellRange(box, spec);
	return c0 !== c1 || r0 !== r1;
}

/// cells touched by any of the boxes, numbered in reading order: [{row, col, n}]
export function usedPages(boxes, spec) {
	const cells = new Map();
	for (const box of boxes) {
		const { c0, c1, r0, r1 } = cellRange(box, spec);
		for (let r = r0; r <= r1; ++r)
			for (let c = c0; c <= c1; ++c)
				cells.set(r + ',' + c, { row: r, col: c });
	}
	return [...cells.values()]
		.sort((a, b) => a.row - b.row || a.col - b.col)
		.map((cell, i) => ({ ...cell, n: i + 1 }));
}

/// bounding box of a patch (flaps and patch number included), print mm
export function patchPrintBox(layout, patch, scale, fontSize, text = 'P00') {
	const box = new THREE.Box2();
	const add = p => {
		const q = applyTransform(p, patch.transform);
		box.expandByPoint(new THREE.Vector2(q.x * scale, -q.y * scale));
	};
	layout.faces.forEach(({ poly }) => poly.forEach(add));
	layout.cuts.forEach(({ flap }) => flap && flap.forEach(add));

	const size = patchLabelSize(patch, fontSize);
	const lp = patchLabelPosition(layout, patch, text, size, scale);
	const half = new THREE.Vector2(text.length * 0.3 * size, size / 2);
	const c = new THREE.Vector2(lp.x * scale, -lp.y * scale);
	box.expandByPoint(c.clone().sub(half)).expandByPoint(c.clone().add(half));
	return box;
}

/**
 * Packs patches onto pages (4 pages per row of the grid), biggest first,
 * each at the first free spot found (bottom-left heuristic). A patch that doesn't fit is turned by 90° if
 * that makes it fit; patches bigger than a page get their own pages.
 * @returns ids of the patches that are bigger than a page
 */
export function arrangeOnPages(graph, layouts, spec, scale, fontSize) {
	const gap = 3; // mm between patches
	const items = layouts.map(layout => {
		const patch = graph.getPatch(layout.id);
		const text = graph.patchLabel(layout.id);
		let angle = patch.transform?.angle ?? 0;
		const sizeOf = a => {
			patch.transform = { x: 0, y: 0, angle: a };
			const box = patchPrintBox(layout, patch, scale, fontSize, text);
			return { box, w: box.max.x - box.min.x, h: box.max.y - box.min.y };
		};
		const fits = s => s.w <= spec.pw && s.h <= spec.ph;
		let s = sizeOf(angle);
		if (!fits(s)) {
			const turned = sizeOf(angle + Math.PI / 2);
			if (fits(turned)) { angle += Math.PI / 2; s = turned; }
		}
		return { patch, angle, ...s, oversize: !fits(s) };
	}).sort((a, b) => b.h - a.h);

	// moves the patch so that the top-left of its box lands on print position (X, Y)
	const place = (item, X, Y) => {
		item.patch.transform = {
			x: (X - item.box.min.x) / scale,
			y: -(Y - item.box.min.y) / scale,
			angle: item.angle,
		};
	};

	// pages are laid out PAGES_PER_ROW per row of the grid
	const PAGES_PER_ROW = 4;
	const pageOrigin = k => [(k % PAGES_PER_ROW) * spec.pw, Math.floor(k / PAGES_PER_ROW) * spec.ph];

	// bottom-left placement: each patch goes to the first page where it fits,
	// at the highest then leftmost free spot next to already placed patches
	const pages = []; // placed rectangles per page, in page coordinates
	const overlaps = (a, b) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
	for (const item of items.filter(i => !i.oversize)) {
		for (let k = 0; ; ++k) {
			pages[k] ??= [];
			const placed = pages[k];
			const candidates = [{ x: 0, y: 0 }];
			placed.forEach(r => candidates.push({ x: r.x + r.w + gap, y: r.y }, { x: r.x, y: r.y + r.h + gap }, { x: 0, y: r.y + r.h + gap }));
			const spot = candidates
				.map(c => ({ ...c, w: item.w, h: item.h }))
				.filter(c => c.x + c.w <= spec.pw && c.y + c.h <= spec.ph && !placed.some(r => overlaps(c, r)))
				.sort((a, b) => a.y - b.y || a.x - b.x)[0];
			if (!spot) continue;
			placed.push(spot);
			const [ox, oy] = pageOrigin(k);
			place(item, ox + spot.x, oy + spot.y);
			break;
		}
	}

	// patches bigger than a page: each on its own block of pages, below the others
	let y = Math.ceil(pages.length / PAGES_PER_ROW) * spec.ph;
	const oversize = [];
	for (const item of items.filter(i => i.oversize)) {
		place(item, 0, y);
		y += Math.ceil(item.h / spec.ph) * spec.ph;
		oversize.push(item.patch.id);
	}
	return oversize;
}
