import { itemsSvg, textWidth } from './drawing.js';

/**
 * Patch numbers of the 3D (SVG) view: a column of labels left of the drawing
 * ("A 17/23": patch 17 of the 23 of group A), each with a leader line ending
 * in a dot on a visible part of its patch. Merged, the patches of a group of
 * which none is exploded share the name of the group ("A"), and the groups
 * left attached together share one label ("A-B").
 */

/// name in the sidebar -> value
export const CALLOUT_MODES = { 'merge attached': 'merged', 'every patch': 'patches', 'none': 'none' };

const FONT = 'Montserrat, Arial, Helvetica, sans-serif';
const INK = '#111';
const MARGIN = 10; // px around the column of labels
const GAP = 2.5;   // between the labels and the drawing, times the size of the text

function insidePolygon([x, y], poly) {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, yi] = poly[i], [xj, yj] = poly[j];
		if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

/// distance from a point to the outline of a polygon
function clearance([x, y], poly) {
	let min = Infinity;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [ax, ay] = poly[j];
		const dx = poly[i][0] - ax, dy = poly[i][1] - ay;
		const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
		min = Math.min(min, Math.hypot(x - ax - t * dx, y - ay - t * dy));
	}
	return min;
}

/**
 * Sets of patches sharing a label: [{group, from, to, total, ids}] (from, to: numbers in the group),
 * or {groups, whole: true, ids} (whole groups; merged, all the attached ones share it)
 */
function labelledRuns(graph, shown, exploded, explodedGroups, mode) {
	const runs = [];
	let attached = null; // whole groups not exploded
	for (const g of graph.groups) {
		const patches = graph.groupPatches(g.id);
		const drawn = patches.filter(p => shown.has(p.id)).map(p => p.id);
		if (mode === 'merged' && drawn.length && !drawn.some(id => exploded.has(id))) {
			if (explodedGroups.has(g.id)) runs.push({ groups: [g.id], whole: true, ids: new Set(drawn) });
			else if (attached) {
				attached.groups.push(g.id);
				drawn.forEach(id => attached.ids.add(id));
			} else runs.push(attached = { groups: [g.id], whole: true, ids: new Set(drawn) });
			continue;
		}
		// connected pieces of attached patches: the smallest index of the piece, per patch
		const piece = patches.map((_, i) => i);
		if (mode === 'merged') {
			const index = new Map(patches.map((p, i) => [p.id, i]));
			const attached = id => index.has(id) && shown.has(id) && !exploded.has(id);
			const mesh = graph.mesh;
			patches.filter(p => attached(p.id)).forEach(p => {
				for (const f of graph.patchFaces(p.id)) for (const d of mesh.faceDarts(f)) {
					const h = mesh.faceOf(mesh.phi2(d));
					const other = h >= 0 ? graph.facePatch[h] : null;
					if (other === null || other === p.id || !attached(other)) continue;
					const a = piece[index.get(p.id)], b = piece[index.get(other)];
					if (a !== b) piece.forEach((c, i) => { if (c === a || c === b) piece[i] = Math.min(a, b); });
				}
			});
		}
		let run = null;
		patches.forEach((p, i) => {
			if (!shown.has(p.id)) { run = null; return; }
			if (run && run.piece === piece[i]) {
				run.to = i + 1;
				run.ids.add(p.id);
			} else {
				run = { group: g.id, total: patches.length, piece: piece[i], from: i + 1, to: i + 1, ids: new Set([p.id]) };
				runs.push(run);
			}
		});
	}
	return runs;
}

/**
 * Labels and the points they refer to: [{text, x, y}].
 * @param faces drawn faces, farthest first: {patch, screen: [[x, y]…]}
 * @param exploded ids of the exploded patches
 * @param explodedGroups ids of the exploded groups
 * @param area visible part of the drawing: [left, top, right, bottom]
 * @param unlabelled ids of the patches left without a number
 */
export function patchCallouts(graph, faces, exploded, explodedGroups, mode, [left, top, right, bottom], unlabelled = new Set()) {
	const boxes = faces.map(({ screen }) => {
		const xs = screen.map(p => p[0]), ys = screen.map(p => p[1]);
		return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
	});
	/// patch drawn last at a point
	const patchAt = p => {
		for (let i = faces.length - 1; i >= 0; --i) {
			const [x0, y0, x1, y1] = boxes[i];
			if (p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1 && insidePolygon(p, faces[i].screen)) return faces[i].patch;
		}
		return null;
	};

	const byPatch = new Map();
	for (const face of faces) {
		if (face.patch === null || unlabelled.has(face.patch)) continue;
		if (!byPatch.has(face.patch)) byPatch.set(face.patch, []);
		byPatch.get(face.patch).push(face.screen);
	}

	const callouts = [];
	for (const run of labelledRuns(graph, new Set(byPatch.keys()), exploded, explodedGroups, mode)) {
		// face centers, and points between them and the corners for partly hidden faces
		const candidates = [];
		for (const id of run.ids) for (const poly of byPatch.get(id)) {
			const c = [0, 1].map(k => poly.reduce((s, p) => s + p[k], 0) / poly.length);
			for (const p of [c, ...[0.35, 0.7].flatMap(t => poly.map(v => [c[0] + (v[0] - c[0]) * t, c[1] + (v[1] - c[1]) * t]))]) {
				if (p[0] < left || p[1] < top || p[0] > right || p[1] > bottom || !insidePolygon(p, poly)) continue;
				candidates.push({ p, score: clearance(p, poly) });
			}
		}
		// the point farthest from the edges of its face, among the visible ones
		candidates.sort((a, b) => b.score - a.score);
		const best = candidates.find(({ p }) => run.ids.has(patchAt(p)));
		if (!best) continue; // hidden behind other patches
		const { from, to, total } = run;
		const text = run.whole ? run.groups.map(g => graph.groupLabel(g)).join('-')
			: graph.groupLabel(run.group) + ` ${from}/${total}` + (to > from ? ` - ${to}/${total}` : '');
		callouts.push({ text, x: best.p[0], y: best.p[1] });
	}
	return callouts;
}

/// increasing positions at least `gap` apart, as close as possible to the sorted `ys`, in [min, max]
function spread(ys, gap, min, max) {
	// without the gaps: the closest non-decreasing sequence (neighbours in the wrong order are averaged)
	const blocks = [];
	ys.forEach((y, i) => {
		let block = { sum: y - i * gap, n: 1 };
		while (blocks.length && blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n > block.sum / block.n) {
			const last = blocks.pop();
			block = { sum: last.sum + block.sum, n: last.n + block.n };
		}
		blocks.push(block);
	});
	const top = Math.max(min, max - (ys.length - 1) * gap);
	return blocks.flatMap(b => new Array(b.n).fill(b.sum / b.n))
		.map((y, i) => Math.max(min, Math.min(top, y)) + i * gap);
}

/// size of the text: smaller when the column is higher than the image
const fitSize = (count, height, labelSize, margin) => Math.min(labelSize, (height - 2 * margin) / (count * 1.35));

/// size of the text and width to keep free left of the drawing, for a column of labels in an image of some height
export function calloutsColumn(callouts, height, { labelSize, labelMargin = MARGIN, font = FONT }) {
	if (!callouts.length) return { size: labelSize, width: 0 };
	const size = fitSize(callouts.length, height, labelSize, labelMargin);
	return { size, width: labelMargin + Math.max(...callouts.map(c => textWidth(c.text, size, font))) + size * GAP };
}

/**
 * Labels, lines and dots, as drawing items.
 * @param drawingLeft left side of the drawing
 * @param options {labelSize (px), labelLeft (px kept free left of the labels), labelMargin (px), font}
 */
export function calloutItems(callouts, drawingLeft, height, { labelSize = 15, labelLeft = 0, labelMargin: margin = MARGIN, font = FONT }) {
	if (!callouts.length) return [];
	const size = fitSize(callouts.length, height, labelSize, margin);
	const gap = size * 1.35;

	const sorted = [...callouts].sort((a, b) => a.y - b.y);
	const ys = spread(sorted.map(c => c.y), gap, margin + size / 2, height - margin - size / 2);
	const labels = sorted.map((c, i) => ({ ...c, ly: ys[i], w: textWidth(c.text, size, font) }));

	// left of the drawing, as far as there is room
	const column = Math.max(...labels.map(l => l.w));
	const left = Math.max(labelLeft + margin, drawingLeft - column - size * GAP);

	// lines that cross: exchange their labels
	const start = left + column;
	const lineY = (l, x) => l.ly + (l.y - l.ly) * (x - start) / (l.x - start || 1);
	for (let pass = 0, swapped = true; swapped && pass < labels.length; ++pass) {
		swapped = false;
		for (let i = 0; i < labels.length; ++i) for (let j = i + 1; j < labels.length; ++j) {
			const a = labels[i], b = labels[j];
			const x = Math.min(a.x, b.x);
			if (x <= start || (a.ly - b.ly) * (lineY(a, x) - lineY(b, x)) >= 0) continue;
			[a.ly, b.ly] = [b.ly, a.ly];
			swapped = true;
		}
	}

	const out = [];
	for (const l of labels) {
		const x1 = left + l.w + size * 0.6;
		if (l.x > x1) out.push({ type: 'line', a: [x1, l.ly], b: [l.x, l.y], stroke: INK, width: 0.8 });
		out.push({ type: 'circle', x: l.x, y: l.y, r: size * 0.2, fill: INK, stroke: '#ffffff', width: 0.8 });
	}
	for (const l of labels) {
		// readable over the drawing when there is no room beside it
		if (left + l.w > drawingLeft)
			out.push({ type: 'rect', x: left - 2, y: l.ly - gap / 2, w: l.w + 4, h: gap, fill: '#ffffff', opacity: 0.8 });
		out.push({ type: 'text', x: left, y: l.ly + size * 0.35, size, text: l.text });
	}
	return out;
}

export function calloutsSvg(items, font = FONT) {
	// clicks go through to the patches
	return items.length ? `<g class="callouts" pointer-events="none" font-family="${font}" fill="${INK}">\n${itemsSvg(items)}\n</g>` : '';
}
