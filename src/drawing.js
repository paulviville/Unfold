/**
 * Flat drawings: lists of simple items, written as SVG here and as PDF in
 * pdfWriter.js. Coordinates have y pointing down.
 *
 *   {type: 'polygon', points: [[x, y]…], fill, stroke, width, patch (id or null)}
 *   {type: 'line', a: [x, y], b: [x, y], stroke, width, round (line caps), dash ([lengths], optional)}
 *   {type: 'circle', x, y, r, fill, stroke, width}
 *   {type: 'path', outlines, fill, stroke, width}: closed outlines, with holes (even-odd) and sharp corners; each is
 *     a list of steps, [x, y] (the start, then lines) or [x1, y1, x2, y2, x, y] (Bézier curves)
 *   {type: 'rect', x, y, w, h, fill, opacity}
 *   {type: 'text', x (left), y (baseline), size, text, bold, fill}
 */

/// has the same letter widths as the Helvetica of the PDF files
export const PRINT_FONT = 'Arial, Helvetica, sans-serif';

const fmt = x => (Math.round(x * 100) / 100).toString();

export const escapeXml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const WRITERS = {
	polygon: ({ points, fill, stroke, width, patch }) =>
		`<polygon${patch === null ? '' : ` data-patch="${patch}"`} points="${points.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round"/>`,
	line: ({ a, b, stroke, width, round, dash }) =>
		`<line x1="${fmt(a[0])}" y1="${fmt(a[1])}" x2="${fmt(b[0])}" y2="${fmt(b[1])}" stroke="${stroke}" stroke-width="${width}"${round ? ' stroke-linecap="round"' : ''}${dash ? ` stroke-dasharray="${dash.map(fmt).join(' ')}"` : ''}/>`,
	circle: ({ x, y, r, fill, stroke, width }) =>
		`<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(r)}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`,
	path: ({ outlines, fill, stroke, width }) => {
		const d = outlines.map(steps => steps.map((s, i) => (i ? (s.length > 2 ? 'C' : 'L') : 'M') + s.map(fmt).join(' ')).join('') + 'Z').join('');
		return `<path d="${d}" fill="${fill}" fill-rule="evenodd" stroke="${stroke}" stroke-width="${width}" stroke-miterlimit="10"/>`;
	},
	rect: ({ x, y, w, h, fill, opacity }) =>
		`<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" fill="${fill}" fill-opacity="${opacity}"/>`,
	text: ({ x, y, size, text, bold, fill }) =>
		`<text x="${fmt(x)}" y="${fmt(y)}" font-size="${fmt(size)}"${bold ? ' font-weight="bold"' : ''}${fill ? ` fill="${fill}"` : ''}>${escapeXml(text)}</text>`,
};

export const itemsSvg = items => items.map(item => WRITERS[item.type](item)).join('\n');

let measureContext = null;
export function textWidth(text, size, font, bold = false) {
	measureContext ??= document.createElement('canvas').getContext('2d');
	measureContext.font = `${bold ? 'bold ' : ''}${size}px ${font}`;
	return measureContext.measureText(text).width;
}
