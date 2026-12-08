import { VALLEY_DASH, MOUNTAIN_DASH } from './svgExport.js';

/**
 * Pictures without text on how to cut, fold and glue the patches, in every
 * booklet. They use the conventions of the 2D exports: solid cut lines, dashed
 * valley folds, dash-dot-dot mountain folds, grey flaps, and the same number on
 * both sides of a glued edge.
 *
 * Each is made of drawing items (drawing.js) in units of its own, then fitted in its box.
 */

const INK = '#111111';
const PAPER = '#ffffff', SHADE = '#ececec', FLAP = '#cccccc';
const LINE = 1.2;
const dash = pattern => pattern.split(' ').map(x => Number(x) * 1.9);
const VALLEY = dash(VALLEY_DASH), MOUNTAIN = dash(MOUNTAIN_DASH);

// ---------- items ----------

const area = (points, fill) => ({ type: 'polygon', points, fill, stroke: fill, width: 0.1, patch: null });
const shape = (points, fill, width = LINE) => ({ type: 'polygon', points, fill, stroke: INK, width, patch: null });
const cut = (a, b, width = LINE) => ({ type: 'line', a, b, stroke: INK, width, round: true });
const fold = (a, b, pattern) => ({ type: 'line', a, b, stroke: INK, width: LINE * 0.75, dash: pattern });
const circle = ([x, y], r, fill, width = LINE) => ({ type: 'circle', x, y, r, fill, stroke: INK, width });
/// centered; the digits of Arial are 0.556 wide
const number = (text, [x, y], size) => ({ type: 'text', x: x - text.length * 0.278 * size, y: y + 0.36 * size, size, text, fill: INK });

const polar = ([x, y], r, degrees) => [x + r * Math.cos(degrees * Math.PI / 180), y + r * Math.sin(degrees * Math.PI / 180)];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function arrow(a, b, width, head) {
	const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
	const u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
	const base = [b[0] - u[0] * head, b[1] - u[1] * head];
	const side = s => [base[0] - u[1] * s * head * 0.6, base[1] + u[0] * s * head * 0.6];
	return [{ ...cut(a, base, width), round: false }, area([b, side(1), side(-1)], INK)];
}

// ---------- pictures ----------

/// a pair of open scissors; its blades cross at `at` and point in a direction
function scissors(at, degrees) {
	const half = s => {
		const place = ([x, y]) => {
			const l = Math.hypot(x, y) * 1.15, a = Math.atan2(s * y, x) * 180 / Math.PI;
			return polar(at, l, degrees + a + s * 13);
		};
		return [
			cut(place([0, 0]), place([-19, -2]), 3.6),
			circle(place([-27, -5]), 9, PAPER, 3.2),
			shape([[-3, -2.6], [33, 0.6], [30, 2.8], [-3, 2.6]].map(place), PAPER, 1),
		];
	};
	return [...half(1), ...half(-1), { ...circle(at, 1.6, INK), width: 0.1 }];
}

/// a patch on its sheet, cut along its thick outline, then the patch alone
function cutting() {
	const R = 50, THICK = 3;
	/// the patch around `o`: five triangles and a flap in the gap, that goes from 0 to 60 degrees
	const net = (o, width) => {
		const corners = [60, 120, 180, 240, 300, 360].map(a => polar(o, R, a));
		const along = [0.5, Math.sqrt(3) / 2];
		const flap = [[0, 0], [0.24, 0.17], [0.88, 0.17], [1, 0]].map(([x, y]) =>
			[o[0] + R * (x * along[0] + y * along[1]), o[1] + R * (x * along[1] - y * along[0])]);
		return [
			area([o, ...corners], PAPER),
			area(flap, FLAP),
			...corners.slice(0, 5).map(c => fold(o, c, VALLEY)),
			// the whole outline: around the triangles, then into the gap and around the flap
			...[...corners, ...flap].map((p, i, all) => [p, all[(i + 1) % all.length]]).map(([a, b]) => cut(a, b, width)),
		];
	};
	const sheet = [[0, 0], [132, 0], [132, 112], [0, 112]];
	const on = [62, 56], alone = [232, 56];
	return [
		{ ...shape(sheet, SHADE, 0.6), stroke: '#999999' },
		...net(on, THICK),
		...scissors(mix(polar(on, R, 0), polar(on, R, 300), 0.25), 240),
		...arrow([146, 56], [174, 56], 2.4, 10),
		...net(alone, LINE),
	];
}

/// point at x along a strip of paper, y deep, z high, seen from above
const seen = (x, y, z, [ox, oy] = [0, 0]) => [ox + x + 0.32 * y, oy - z - 0.72 * y];

/// a strip with a mountain and a valley fold, flat then folded
function folding() {
	const DEPTH = 88;
	const strip = (profile, fills, at) => {
		const front = profile.map(([x, z]) => seen(x, 0, z, at)), back = profile.map(([x, z]) => seen(x, DEPTH, z, at));
		return [
			...fills.map((fill, i) => area([front[i], front[i + 1], back[i + 1], back[i]], fill)),
			...[front, back].flatMap(side => side.slice(1).map((p, i) => cut(side[i], p))),
			cut(front[0], back[0]), cut(front[3], back[3]),
			fold(front[1], back[1], MOUNTAIN), fold(front[2], back[2], VALLEY),
		];
	};
	const at = [176, 0], ground = (x, y) => seen(x, y, 0, at);
	const w = 27, h = 21;
	return [
		...strip([[0, 0], [34, 0], [68, 0], [102, 0]], [PAPER, PAPER, PAPER], [0, 0]),
		...arrow([140, -32], [168, -32], 2.4, 10),
		// shadow, and the inside of the first fold
		area([ground(2 * w, 0), ground(3 * w + 8, 0), ground(3 * w + 8, DEPTH), ground(2 * w, DEPTH)], SHADE),
		area([ground(0, 0), seen(w, 0, h, at), ground(2 * w, 0)], FLAP),
		...strip([[0, 0], [w, h], [2 * w, 0], [3 * w, h]], [PAPER, SHADE, PAPER], at),
	];
}

/// glue on a flap, the edge with the same number comes over it, then both are together
function gluing() {
	const DEPTH = 84, W = 40, H = 17, SIZE = 11;
	const panel = (a, b, at, fill) => shape([seen(a[0], 0, a[1], at), seen(b[0], 0, b[1], at), seen(b[0], DEPTH, b[1], at), seen(a[0], DEPTH, a[1], at)], fill);
	const left = [0, 0], top = [W, H], right = [2 * W, 0];
	/// t: from the glued edge to the other side of a panel; y: 0 to 1
	const on = (side, t, y, at) => {
		const [x, z] = mix(top, side, t);
		return seen(x, y * DEPTH, z, at);
	};
	const flap = at => [[0, 0.02], [0.34, 0.12], [0.34, 0.88], [0, 0.98]].map(([t, y]) => on(right, t, y, at));
	const first = [0, 0], apart = [42, -6], second = [206, 0];

	const tip = on(right, 0.17, 0.8, first);
	const bottle = points => points.map(([x, y]) => {
		const a = -28 * Math.PI / 180;
		return [tip[0] + x * Math.cos(a) - y * Math.sin(a), tip[1] - 2 + x * Math.sin(a) + y * Math.cos(a)];
	});
	const glued = flap(second);
	return [
		shape(flap(first), FLAP),
		panel(left, top, first, PAPER),
		{ ...cut(on(left, 0, 0, first), on(left, 0, 1, first)), stroke: PAPER },
		fold(on(left, 0, 0, first), on(left, 0, 1, first), MOUNTAIN),
		...[0.2, 0.32, 0.44, 0.56, 0.68, 0.8].map(y => circle(on(right, 0.17, y, first), 2, PAPER, 0.8)),
		panel(top, right, apart, SHADE),
		...arrow(on(right, 0.12, 0.5, apart), on(right, 0.2, 0.5, [apart[0] - 26, apart[1] + 4]), 1.6, 7),
		shape(bottle([[-1.2, 0], [1.2, 0], [4, -13], [-4, -13]]), PAPER),
		shape(bottle([[-8, -13], [8, -13], [8, -38], [-8, -38]]), FLAP),
		number('42', on(left, 0.4, 0.5, first), SIZE),
		number('42', on(right, 0.42, 0.5, apart), SIZE),
		...arrow([168, -36], [196, -36], 2.4, 10),
		panel(left, top, second, PAPER),
		panel(top, right, second, SHADE),
		// the flap, under the second part
		...glued.slice(1).map((p, i) => ({ ...fold(glued[i], p, [1.5, 2]), stroke: '#777777' })),
		number('42', on(left, 0.4, 0.5, second), SIZE),
		number('42', on(right, 0.55, 0.5, second), SIZE),
	];
}

const DRAWINGS = { cut: cutting, fold: folding, glue: gluing };
export const GUIDES = Object.keys(DRAWINGS);

/// corners of the part of the plane that an item covers
function extent(item) {
	if (item.type === 'polygon') return item.points;
	if (item.type === 'line') return [item.a, item.b];
	if (item.type === 'circle') return [[item.x - item.r, item.y - item.r], [item.x + item.r, item.y + item.r]];
	return []; // the texts are inside the drawing
}

/// a guide fitted in a w x h px image, in the format of pictureItems (booklet.js)
export function guideItems(name, w, h) {
	const items = DRAWINGS[name]();
	const points = items.flatMap(extent);
	const [xs, ys] = [0, 1].map(i => points.map(p => p[i]));
	const pad = 2; // thick lines
	const left = Math.min(...xs) - pad, top = Math.min(...ys) - pad;
	const width = Math.max(...xs) + pad - left, height = Math.max(...ys) + pad - top;
	const k = Math.min(w / width, h / height);
	const x0 = (w - width * k) / 2 - left * k, y0 = (h - height * k) / 2 - top * k;
	const place = ([x, y]) => [x0 + x * k, y0 + y * k];
	const placed = items.map(item => {
		const out = { ...item };
		for (const key of ['width', 'r', 'size']) if (key in item) out[key] = Number((item[key] * k).toFixed(3));
		for (const key of ['a', 'b']) if (key in item) out[key] = place(item[key]);
		if (item.points) out.points = item.points.map(place);
		if (item.dash) out.dash = item.dash.map(l => l * k);
		if ('x' in item) [out.x, out.y] = place([item.x, item.y]);
		return out;
	});
	const isText = item => item.type === 'text';
	return { faces: placed.filter(item => !isText(item)), clip: null, labels: placed.filter(isText) };
}
