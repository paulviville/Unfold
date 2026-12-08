/**
 * Minimal PDF files, written by hand (no dependency): used by the 2D export
 * (pdfExport.js) and the booklet (bookletPdf.js). Everything stays ASCII, so
 * that the length of a string is its length in bytes.
 */

export const PT_PER_MM = 72 / 25.4;

export const num = x => {
	const r = Math.round(x * 1000) / 1000;
	return Object.is(r, -0) ? '0' : String(r);
};

// characters 128 to 159 of the WinAnsi encoding; 160 to 255 are those of Unicode
const WIN_ANSI = '€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ';

/// content of a (string): other letters than the western European ones become "?"
export const escapeText = s => [...s.normalize('NFC')].map(c => {
	const code = c.codePointAt(0);
	if (code >= 32 && code < 127) return '\\()'.includes(c) ? '\\' + c : c;
	const byte = code >= 160 && code < 256 ? code : code >= 256 ? WIN_ANSI.indexOf(c) + 128 : 0;
	return byte >= 128 ? '\\' + byte.toString(8) : '?';
}).join('');

export class PdfWriter {
	constructor() {
		this.objects = []; // index i -> object number i + 1
		this.pageIds = [];
		this.catalog = this.add(null);
		this.pagesObj = this.add(null);
		const font1 = this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
		const font2 = this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
		/// resources of the fonts: F1 regular, F2 bold
		this.fonts = `/Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >>`;
	}

	/// @returns the number of the object
	add(body) {
		this.objects.push(body);
		return this.objects.length;
	}

	addStream(dict, data) {
		return this.add(`<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`);
	}

	/// width, height in mm; content in points, y up
	addPage(width, height, content, resources = '') {
		const id = this.addStream('', content);
		this.pageIds.push(this.add(`<< /Type /Page /Parent ${this.pagesObj} 0 R /MediaBox [0 0 ${num(width * PT_PER_MM)} ${num(height * PT_PER_MM)}] ` +
			`/Resources << ${this.fonts}${resources} >> /Contents ${id} 0 R >>`));
	}

	/// the file; catalogEntries: added to the document catalog
	finish(catalogEntries = '') {
		const { objects, pageIds, catalog, pagesObj } = this;
		objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R${catalogEntries} >>`;
		objects[pagesObj - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
		const parts = ['%PDF-1.4\n'];
		let length = parts[0].length;
		const offsets = objects.map((body, i) => {
			const offset = length;
			parts.push(`${i + 1} 0 obj\n${body}\nendobj\n`);
			length += parts[parts.length - 1].length;
			return offset;
		});
		parts.push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
			offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join(''),
			`trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${length}\n%%EOF\n`);
		return parts.join('');
	}
}

// ---------- drawing items (see drawing.js) ----------

/// "r g b" of #rgb or #rrggbb
function rgb(hex) {
	const h = hex.length === 4 ? [...hex.slice(1)].map(c => c + c).join('') : hex.slice(1);
	return [0, 2, 4].map(i => num(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');
}

const point = ([x, y]) => `${num(x)} ${num(y)}`;

const WRITERS = {
	polygon: ({ points, fill, stroke, width }) =>
		`${rgb(fill)} rg ${rgb(stroke)} RG ${num(width)} w ${points.map((p, i) => `${point(p)} ${i ? 'l' : 'm'}`).join(' ')} b`,
	line: ({ a, b, stroke, width, round, dash }) =>
		`${round ? 1 : 0} J ${rgb(stroke)} RG ${num(width)} w ${dash ? `[${dash.map(num).join(' ')}] 0 d ` : ''}${point(a)} m ${point(b)} l S${dash ? ' [] 0 d' : ''}`,
	circle: ({ x, y, r, fill, stroke, width }) => {
		const k = r * 0.5523;
		const curves = [[r, k, k, r, 0, r], [-k, r, -r, k, -r, 0], [-r, -k, -k, -r, 0, -r], [k, -r, r, -k, r, 0]]
			.map(c => `${[0, 2, 4].map(i => point([x + c[i], y + c[i + 1]])).join(' ')} c`).join(' ');
		return `${rgb(fill)} rg ${rgb(stroke)} RG ${num(width)} w ${point([x + r, y])} m ${curves} b`;
	},
	path: ({ outlines, fill, stroke, width }) => {
		const steps = outlines.map(o => o.map((s, i) => `${s.map(num).join(' ')} ${i ? (s.length > 2 ? 'c' : 'l') : 'm'}`).join(' ') + ' h').join(' ');
		return `q 0 j 10 M ${rgb(fill)} rg ${rgb(stroke)} RG ${num(width)} w ${steps} B* Q`;
	},
	rect: ({ x, y, w, h, fill }) => `q /Veil gs ${rgb(fill)} rg ${num(x)} ${num(y)} ${num(w)} ${num(h)} re f Q`,
	text: ({ x, y, size, text, bold, fill = '#111' }) =>
		`BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${rgb(fill)} rg 1 0 0 -1 ${num(x)} ${num(y)} Tm (${escapeText(text)}) Tj ET`,
};

/// page resources needed by itemsPdf (the opacity of the rectangles behind the labels)
export const ITEM_RESOURCES = ' /ExtGState << /Veil << /ca 0.8 >> >>';

/// drawing commands, for a space where y points down
export const itemsPdf = items => ['1 j', ...items.map(item => WRITERS[item.type](item))].join('\n');
