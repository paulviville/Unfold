import * as THREE from '../CMapJS/Libs/three.module.js';
import { buildPrintLayout, backMirrorAxis } from './printLayout.js';
import { escapeXml } from './drawing.js';

// dash patterns (mm), shared with the PDF export
export const VALLEY_DASH = '3 1.5';
export const MOUNTAIN_DASH = '4 1 0.6 1 0.6 1';

/// fold legend, drawn in the bottom margin
function legend(box, margin, fmt) {
	const y = box.max.y - margin / 2;
	const size = Math.min(3, margin * 0.35);
	const entries = [['valley', 'valley fold'], ['mountain', 'mountain fold'], ['cut', 'cut']];
	let x = box.min.x + margin;
	const out = entries.map(([kind, text]) => {
		const cls = kind === 'cut' ? 'cut' : `fold ${kind}`;
		const s = `<line class="${cls}" x1="${fmt(x)}" y1="${fmt(y)}" x2="${fmt(x + 12)}" y2="${fmt(y)}"/>` +
			`<text class="legend-label" x="${fmt(x + 14)}" y="${fmt(y)}" font-size="${fmt(size)}">${text}</text>`;
		x += 14 + text.length * size * 0.55 + 8;
		return s;
	});
	return `<g id="legend">${out.join('')}</g>`;
}

/**
 * SVG export of the unfolded patches, in millimetres.
 *
 * - cut lines (patch and flap outlines): solid black
 * - folds, including the fold line of each flap: dashed (valley) or
 *   dash-dot-dot (mountain), with a legend in the bottom margin
 * - every cut edge carries its number on both sides, so matching edges can be glued
 * - exactly one side of each glued edge carries a flap
 * - each patch is labelled with its group and number (A1, Wing 2…)
 * - faces filled with the colours of the patches (fill: 'colouring'); seen from the
 *   inside, the colours are on the back of the sheet: a second drawing, mirrored
 *
 * @returns {svg, back}: back is null when nothing is printed on the back
 */
export function exportSvg(graph, userOptions) {
	const { patches, box, options, hasBack } = buildPrintLayout(graph, userOptions);

	const fmt = x => (Math.round(x * 1000) / 1000).toString();
	const pts = poly => poly.map(p => `${fmt(p.x)},${fmt(p.y)}`).join(' ');

	const draw = item => {
		switch (item.type) {
			case 'polygon':
				// without colors, faces and flaps are filled in white
				const fill = item.kind === 'face'
					? ` fill="${item.color ?? '#ffffff'}"`
					: ` fill="${options.fill === 'colouring' ? '#eeeeee' : '#ffffff'}"`;
				return `<polygon class="${item.kind}"${fill} points="${pts(item.points)}"/>`;
			case 'line': {
				const cls = item.kind === 'cut' ? 'cut' : `fold ${item.kind}`;
				return `<line class="${cls}" x1="${fmt(item.a.x)}" y1="${fmt(item.a.y)}" x2="${fmt(item.b.x)}" y2="${fmt(item.b.y)}"/>`;
			}
			case 'text': {
				const rotate = item.angle ? ` transform="rotate(${fmt(item.angle)} ${fmt(item.x)} ${fmt(item.y)})"` : '';
				return `<text class="${item.kind}-label" x="${fmt(item.x)}" y="${fmt(item.y)}" font-size="${fmt(item.size)}"${rotate}>${escapeXml(item.text)}</text>`;
			}
		}
	};

	const groups = patches.map(({ number, items }) =>
		`<g id="patch-${escapeXml(number.replace(/\s/g, '-'))}">\n  ${items.map(draw).join('\n  ')}\n</g>`);

	const size = box.getSize(new THREE.Vector2());
	const sw = fmt(options.strokeWidth);
	const head = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(size.x)}mm" height="${fmt(size.y)}mm" viewBox="${fmt(box.min.x)} ${fmt(box.min.y)} ${fmt(size.x)} ${fmt(size.y)}">
`;

	// back: the colours, mirrored, expanded by a stroke of their own colour
	let back = null;
	if (hasBack) {
		const mirror = backMirrorAxis(size.x, size.y, options.duplexFlip) === 'x'
			? `matrix(-1 0 0 1 ${fmt(box.min.x + box.max.x)} 0)` : `matrix(1 0 0 -1 0 ${fmt(box.min.y + box.max.y)})`;
		const width = fmt(2 * options.bleed);
		const polygons = patches.filter(p => p.back.length).map(({ number, back }) =>
			`<g id="back-${escapeXml(number.replace(/\s/g, '-'))}">\n  ` + back.map(item =>
				`<polygon fill="${item.color}"${options.bleed > 0 ? ` stroke="${item.color}" stroke-width="${width}" stroke-linejoin="round"` : ''} points="${pts(item.points)}"/>`).join('\n  ') + '\n</g>');
		back = `${head}<g transform="${mirror}">\n${polygons.join('\n')}\n</g>\n</svg>\n`;
	}

	const svg = `${head}<style>
  .face { stroke: none; }
  .flap { stroke: none; }
  .cut { stroke: #000; stroke-width: ${sw}; stroke-linecap: round; }
  .fold { stroke: #444; stroke-width: ${sw}; }
  .fold.valley { stroke-dasharray: ${VALLEY_DASH}; }
  .fold.mountain { stroke-dasharray: ${MOUNTAIN_DASH}; }
  text { font-family: Arial, Helvetica, sans-serif; text-anchor: middle; dominant-baseline: central; }
  .edge-label { fill: #222; dominant-baseline: alphabetic; }
  .flap-label { fill: #888; }
  .patch-label { fill: #000; font-weight: bold; }
  .legend-label { fill: #444; text-anchor: start; }
</style>
${groups.join('\n')}
${legend(box, options.margin, fmt)}
</svg>
`;
	return { svg, back };
}
