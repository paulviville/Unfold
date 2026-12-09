import * as THREE from '../CMapJS/Libs/three.module.js';
import { unfoldAll, autoArrange, applyTransform, labelSizes, patchLabelPosition, edgeLabelSettings } from './unfold.js';

/**
 * Builds the printable drawing of the unfolded patches, shared by the SVG and
 * PDF exporters. Coordinates are in millimetres, y pointing down (so the
 * drawing looks like the 2D view).
 *
 * Primitives:
 *   {type: 'polygon', kind: 'face' | 'flap', points, color?}
 *   {type: 'line', kind: 'cut' | 'mountain' | 'valley', a, b}
 *   {type: 'text', kind: 'edge' | 'flap' | 'patch', text, x, y, size, angle (degrees, clockwise), baseline?}
 *   (x, y) is the center of the text, or the center of its baseline when `baseline` is set
 */
export const DEFAULT_PRINT_OPTIONS = {
	scale: 100,         // mm per mesh unit
	flapHeight: 6,      // mm
	fontSize: 3,        // mm
	fillFaces: true,
	side: 'outside',    // side of the surface that is drawn: outside | inside
	margin: 10,         // mm
	strokeWidth: 0.25,  // mm
};

export function buildPrintLayout(graph, userOptions) {
	const options = { ...DEFAULT_PRINT_OPTIONS, ...userOptions };
	const { scale, flapHeight, fontSize } = options;

	const layouts = unfoldAll(graph, flapHeight / scale, options.side);
	autoArrange(graph, layouts);

	const box = new THREE.Box2();
	const patches = [];

	for (const layout of layouts) {
		const patch = graph.getPatch(layout.id);
		const t = patch.transform;
		const sizes = labelSizes(patch, fontSize);
		const pbox = new THREE.Box2(); // this patch only
		const toPrint = p => {
			const q = applyTransform(p, t);
			const r = new THREE.Vector2(q.x * scale, -q.y * scale);
			box.expandByPoint(r);
			pbox.expandByPoint(r);
			return r;
		};
		// drawing order: flaps (fill, outline, number) below the faces, so that a
		// flap overlapping a neighbouring face is hidden by it; then faces; then
		// fold and cut lines and edge numbers on top
		const below = [], faces = [], items = [];

		for (const { poly } of layout.faces)
			faces.push({ type: 'polygon', kind: 'face', points: poly.map(toPrint), color: options.fillFaces ? patch.color : null });

		for (const fold of layout.folds)
			items.push({ type: 'line', kind: fold.type, a: toPrint(fold.a), b: toPrint(fold.b) });

		for (const cut of layout.cuts) {
			const a = toPrint(cut.a), b = toPrint(cut.b);
			if (cut.flap) {
				// the edge becomes the flap's fold line; the flap outline is cut
				items.push({ type: 'line', kind: cut.foldType, a, b });
				const f = cut.flap.map(toPrint);
				below.push({ type: 'polygon', kind: 'flap', points: f });
				for (let i = 0; i < 3; ++i)
					below.push({ type: 'line', kind: 'cut', a: f[i], b: f[i + 1] });
			} else {
				items.push({ type: 'line', kind: 'cut', a, b });
			}
			if (!cut.number) continue;

			const len = a.distanceTo(b);
			const settings = edgeLabelSettings(patch, cut, fontSize);
			const size = Math.min(settings.size, len * 0.5);
			// the text runs along a -> b with the edge as its baseline. With y down,
			// the glyphs' up direction (dir.y, -dir.x) is the face side, so the
			// number reads from inside the face.
			const dir = b.clone().sub(a).normalize();
			const inward = new THREE.Vector2(dir.y, -dir.x);
			const p = a.clone().add(b).multiplyScalar(0.5)
				.addScaledVector(dir, settings.along)
				.addScaledVector(inward, settings.away);
			const angle = Math.atan2(dir.y, dir.x) * 180 / Math.PI;
			items.push({ type: 'text', kind: 'edge', text: String(cut.number), x: p.x, y: p.y, size, angle, baseline: true });
			if (cut.flap) {
				// centered on the flap, reading from the flap side
				const q = a.clone().add(b).multiplyScalar(0.5).addScaledVector(inward, -Math.min(flapHeight, len * 0.45) * 0.5);
				below.push({ type: 'text', kind: 'flap', text: String(cut.number), x: q.x, y: q.y, size, angle: angle + 180 });
			}
		}

		items.unshift(...below, ...faces);

		const number = graph.patchLabel(layout.id);
		const text = number;
		const wp = patchLabelPosition(layout, patch, text, sizes.patch, scale);
		const lp = new THREE.Vector2(wp.x * scale, -wp.y * scale);
		// keep the label inside the page
		const half = new THREE.Vector2(text.length * 0.3 * sizes.patch, sizes.patch / 2);
		box.expandByPoint(lp.clone().sub(half)).expandByPoint(lp.clone().add(half));
		pbox.expandByPoint(lp.clone().sub(half)).expandByPoint(lp.clone().add(half));
		items.push({ type: 'text', kind: 'patch', text, x: lp.x, y: lp.y, size: sizes.patch, angle: 0 });
		patches.push({ number, items, box: pbox });
	}

	if (box.isEmpty()) box.set(new THREE.Vector2(0, 0), new THREE.Vector2(10, 10));
	box.min.subScalar(options.margin);
	box.max.addScalar(options.margin);

	return { patches, box, options };
}
