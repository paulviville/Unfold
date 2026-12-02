import * as THREE from '../CMapJS/Libs/three.module.js';
import { buildPrintLayout } from './printLayout.js';
import { PAPER_SIZES, usedPages } from './pageGrid.js';
import { VALLEY_DASH, MOUNTAIN_DASH } from './svgExport.js';

/**
 * Vector PDF export, written by hand (no dependency).
 *
 * The drawing is stored once as a Form XObject in millimetres and placed on
 * one or several pages at 1:1 scale:
 *  - no page spec ("fit"): a single page the size of the drawing
 *  - a page spec (see pageGrid.js): one page per cell of the page grid that
 *    holds something, each showing its printable area border and position.
 *    It is the grid shown in the 2D view, so what is arranged there is what
 *    gets printed.
 */
export const PAGE_FORMATS = ['fit', ...Object.keys(PAPER_SIZES)];

const PT_PER_MM = 72 / 25.4;

// Helvetica advance widths (1/1000 em) for the characters used in labels
const WIDTHS = {
	regular: { P: 667, ' ': 278, ',': 278, default: 556 },
	bold: { P: 667, ' ': 278, ',': 278, default: 556 },
};

function textWidth(text, size, bold) {
	const w = WIDTHS[bold ? 'bold' : 'regular'];
	return [...text].reduce((s, c) => s + (w[c] ?? w.default), 0) * size / 1000;
}

const num = x => {
	const r = Math.round(x * 1000) / 1000;
	return Object.is(r, -0) ? '0' : String(r);
};

function rgb(hex, alpha = 1) {
	const c = new THREE.Color(hex);
	// emulate transparency over white paper
	return [c.r, c.g, c.b].map(v => num(v * alpha + (1 - alpha))).join(' ');
}

const escapeText = s => s.replace(/[\\()]/g, m => '\\' + m);

const FOLD_GREY = '0.267 0.267 0.267';

/**
 * Fold legend in page space (points, y up), starting at (x, y).
 * @returns {ops, width}
 */
function legend(x, y, strokeWidth) {
	const k = PT_PER_MM;
	const scaleDash = d => d.split(' ').map(v => num(parseFloat(v) * k)).join(' ');
	const entries = [
		[`[${scaleDash(VALLEY_DASH)}] 0 d ${FOLD_GREY} RG`, 'valley fold'],
		[`[${scaleDash(MOUNTAIN_DASH)}] 0 d ${FOLD_GREY} RG`, 'mountain fold'],
		['[] 0 d 0 0 0 RG', 'cut'],
	];
	const ops = [`q ${num(strokeWidth * k)} w`];
	let cx = x;
	for (const [style, text] of entries) {
		ops.push(`${style} ${num(cx)} ${num(y + 2.5)} m ${num(cx + 34)} ${num(y + 2.5)} l S`);
		ops.push(`BT /F1 7 Tf 0.267 0.267 0.267 rg ${num(cx + 38)} ${num(y)} Td (${text}) Tj ET`);
		cx += 38 + textWidth(text, 7, false) + 14;
	}
	ops.push('Q');
	return { ops: ops.join('\n'), width: cx - x - 14 };
}

/// Drawing commands in mm, y pointing down
function drawingStream(patches, options) {
	const out = [];
	out.push(`${num(options.strokeWidth)} w 1 J 1 j`);
	const path = pts => pts.map((p, i) => `${num(p.x)} ${num(p.y)} ${i ? 'l' : 'm'}`).join(' ') + ' h';

	for (const { items } of patches) {
		for (const item of items) {
			if (item.type === 'polygon') {
				// without colors, faces and flaps are filled in white
				if (item.kind === 'flap')
					out.push(`${rgb(options.fillFaces ? '#eeeeee' : '#ffffff')} rg ${path(item.points)} f`); // outline drawn as cut lines
				else
					out.push(`${item.color ? rgb(item.color, 0.35) : rgb('#ffffff')} rg ${path(item.points)} f`);
			} else if (item.type === 'line') {
				const dash = { cut: '[] 0 d 0 0 0 RG', valley: `[${VALLEY_DASH}] 0 d ${FOLD_GREY} RG`, mountain: `[${MOUNTAIN_DASH}] 0 d ${FOLD_GREY} RG` }[item.kind];
				out.push(`${dash} ${num(item.a.x)} ${num(item.a.y)} m ${num(item.b.x)} ${num(item.b.y)} l S`);
			} else if (item.type === 'text') {
				const bold = item.kind === 'patch';
				const color = { edge: '0.133 0.133 0.133', flap: '0.533 0.533 0.533', patch: '0 0 0' }[item.kind];
				const a = item.angle * Math.PI / 180;
				const c = Math.cos(a), s = Math.sin(a);
				// center the text on (x, y): shift by half its width and half the cap
				// height (no vertical shift when (x, y) is on the baseline)
				const w = textWidth(item.text, item.size, bold);
				const capHalf = item.baseline ? 0 : 0.718 * item.size / 2;
				const ox = item.x - c * w / 2 - s * capHalf;
				const oy = item.y - s * w / 2 + c * capHalf;
				// y-down space: glyph up direction is (sin a, -cos a)
				out.push(`BT /${bold ? 'F2' : 'F1'} ${num(item.size)} Tf ${color} rg ${num(c)} ${num(s)} ${num(s)} ${num(-c)} ${num(ox)} ${num(oy)} Tm (${escapeText(item.text)}) Tj ET`);
			}
		}
	}
	return out.join('\n');
}

export function exportPdf(graph, userOptions, spec = null) {
	const { patches, box, options } = buildPrintLayout(graph, userOptions);
	const size = box.getSize(new THREE.Vector2());
	const k = PT_PER_MM;

	// ----- pages -----
	const pages = [];
	if (!spec) {
		const m = options.margin * k;
		pages.push({
			width: size.x, height: size.y,
			content: [
				`q ${num(k)} 0 0 ${num(-k)} ${num(-box.min.x * k)} ${num((size.y + box.min.y) * k)} cm /Fm0 Do Q`,
				m >= 6 * k ? legend(m, m / 2 - 2, options.strokeWidth).ops : '',
			].join('\n'),
		});
	} else {
		// one page per used cell of the page grid
		const cells = usedPages(patches.map(p => p.box), spec);
		const { paperW: w, paperH: h, pw, ph } = spec;
		const m = spec.margin * k;
		const minRow = Math.min(...cells.map(c => c.row)), minCol = Math.min(...cells.map(c => c.col));
		for (const { row, col, n } of cells) {
			const ox = col * pw, oy = row * ph;
			const label = `${spec.format}  page ${n} / ${cells.length}  (row ${row - minRow + 1}, column ${col - minCol + 1})`;
			const key = legend(0, 0, options.strokeWidth);
			const keyOps = legend(w * k - m - key.width, m / 2 - 2, options.strokeWidth).ops; // right-aligned in the footer
			pages.push({
				width: w, height: h,
				content: [
					// printable area frame, used to align pages when a patch spans several
					`q 0.7 0.7 0.7 RG 0.3 w [2 2] 0 d ${num(m)} ${num(m)} ${num(pw * k)} ${num(ph * k)} re S Q`,
					m >= 6 * k ? `BT /F1 7 Tf 0.5 0.5 0.5 rg ${num(m)} ${num(m / 2 - 2)} Td (${escapeText(label)}) Tj ET` : '',
					m >= 6 * k ? keyOps : '',
					`q ${num(m)} ${num(m)} ${num(pw * k)} ${num(ph * k)} re W n`,
					`${num(k)} 0 0 ${num(-k)} ${num(m - ox * k)} ${num(h * k - m + oy * k)} cm /Fm0 Do Q`,
				].join('\n'),
			});
		}
	}

	// ----- objects -----
	const objects = []; // index i -> object number i + 1
	const add = body => { objects.push(body); return objects.length; };
	const stream = (dict, data) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;

	const catalog = add(null);
	const pagesObj = add(null);
	const font1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
	const font2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
	const fonts = `/Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >>`;
	const form = add(stream(
		`/Type /XObject /Subtype /Form /BBox [${num(box.min.x)} ${num(box.min.y)} ${num(box.max.x)} ${num(box.max.y)}] /Resources << ${fonts} >>`,
		drawingStream(patches, options)));

	const pageIds = pages.map(page => {
		const content = add(stream('', page.content));
		return add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${num(page.width * k)} ${num(page.height * k)}] ` +
			`/Resources << ${fonts} /XObject << /Fm0 ${form} 0 R >> >> /Contents ${content} 0 R >>`);
	});
	objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
	objects[pagesObj - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

	// ----- file (ASCII only, so string length == byte length) -----
	let pdf = '%PDF-1.4\n';
	const offsets = objects.map((body, i) => {
		const offset = pdf.length;
		pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
		return offset;
	});
	const xref = pdf.length;
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	pdf += offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return { pdf, pages: pages.length };
}
