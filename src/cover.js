import { Booklet, MIN_PICTURE, pictureSvg } from './booklet.js';
import { PRINT_FONT, itemsSvg } from './drawing.js';
import { logoItems } from './logo.js';

/**
 * Cover page: a single page with the title at the top, the logo, small, centered
 * at the bottom, and 3D (SVG) pictures in between. Pictures work as in the
 * booklet (same view, same saved views), so it is a booklet of one page whose
 * size can be chosen. Units are millimetres, y down.
 */

/// paper: name -> [width, height] in portrait, mm
export const COVER_FORMATS = { A4: [210, 297], A5: [148.5, 210], A3: [297, 420], Letter: [215.9, 279.4] };

const GAP = 5;
const TITLE_SIZE = 0.06; // of the page width
const LOGO_SIZE = 0.09;  // of the page width

export class Cover extends Booklet {
	constructor() {
		super();
		this.pages = 1;
		this.format = 'A4';
		this.orientation = 'portrait';
		this.margin = 15;
	}

	get width() { return this.size[0]; }
	get height() { return this.size[1]; }
	get size() {
		const [w, h] = COVER_FORMATS[this.format] ?? COVER_FORMATS.A4;
		return this.orientation === 'landscape' ? [h, w] : [w, h];
	}
	get titleSize() { return this.width * TITLE_SIZE; }
	get logoSize() { return this.width * LOGO_SIZE; }

	pageName() { return 'cover page'; }
	setPages() {}

	/// paper or orientation: the pictures follow the page, in proportion
	setFormat(format, orientation) {
		const [w0, h0] = [this.width, this.height];
		const arranged = this.isArranged(0);
		this.format = format;
		this.orientation = orientation;
		const kx = this.width / w0, ky = this.height / h0;
		this.pictures.forEach(p => {
			Object.assign(p, { x: p.x * kx, y: p.y * ky, w: Math.max(MIN_PICTURE, p.w * kx), h: Math.max(MIN_PICTURE, p.h * ky) });
			this.keepInside(p);
		});
		if (arranged) this.arrange(0);
	}

	area() {
		const m = this.margin;
		const top = this.title ? m + this.titleSize * 1.5 : m;
		const bottom = m + this.logoSize + GAP;
		return { x: m, y: top, w: this.width - 2 * m, h: this.height - top - bottom };
	}

	/// a saved view, sharing the page with the pictures that were not placed by hand
	add(view) {
		return super.add(view, 0);
	}

	/// title at the top, logo at the bottom
	pageItems() {
		const m = this.margin, size = this.logoSize;
		const logo = logoItems((this.width - size) / 2, this.height - m - size, size);
		if (!this.title) return logo;
		return [this.centeredText(this.title, this.titleSize, m + this.titleSize * 0.8, true, '#111'), ...logo];
	}
}

/// SVG file of a cover page, in millimetres
export function coverSvg(cover, graph) {
	const { width: w, height: h } = cover;
	return '<?xml version="1.0" encoding="UTF-8"?>\n' +
		`<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">\n` +
		`<rect width="${w}" height="${h}" fill="#ffffff"/>\n` +
		cover.pictures.map(p => `<g transform="translate(${p.x} ${p.y})">${pictureSvg(graph, p)}</g>`).join('\n') +
		`\n<g font-family="${PRINT_FONT}">${itemsSvg(cover.pageItems(0))}</g>\n</svg>\n`;
}
