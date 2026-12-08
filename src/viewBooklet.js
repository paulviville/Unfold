import { PAGE_W, PAGE_H, MM_PER_PX, MIN_PICTURE, pictureItems } from './booklet.js';
import { calloutsSvg } from './callouts.js';
import { PRINT_FONT, itemsSvg } from './drawing.js';

/**
 * Booklet view: the pages side by side in reading order, as on a table.
 *
 * Drag a picture to move it, on its page or to another one, with the other
 * selected ones, and its corners to resize it. Ctrl or Shift + click adds a
 * picture to the selection or removes it, and Shift + drag on the background
 * selects the pictures in a rectangle. Drag the background to pan, wheel to
 * zoom. Clicking a page selects it: the next saved picture goes there.
 */

const PAGE_GAP = 14;       // mm between the pages; their name is written there
const DRAG_TOLERANCE = 4;  // px
const HANDLE = 9;          // px
const CORNERS = { nw: [0, 0], ne: [1, 0], sw: [0, 1], se: [1, 1] };

const clamp = (x, min, max) => Math.max(min, Math.min(max, x));

export class ViewBooklet {
	/**
	 * @param pane container element
	 * @param source () => {booklet, graph}
	 * @param onSelect called when the selected pictures or page change
	 */
	constructor(pane, source, onSelect) {
		this.pane = pane;
		this.source = source;
		this.onSelect = onSelect;
		this.selected = [];   // ids of the selected pictures
		this.page = null;     // selected page (never with pictures)
		this.band = null;     // selection rectangle being drawn, {x, y, w, h} on the table (mm)
		this.cache = new Map(); // picture id -> {w, h, markup}
		this.view = { x: 0, y: 0, scale: 1 }; // mm -> px
		this.framed = true;   // until the user pans or zooms
		this.pending = false;

		pane.insertAdjacentHTML('afterbegin', '<svg class="booklet"><g class="sheets"></g><g class="marks"></g></svg>');
		this.svg = pane.querySelector('svg.booklet');
		this.sheets = this.svg.querySelector('.sheets');
		this.marks = this.svg.querySelector('.marks');
		this.setupPointer();
		new ResizeObserver(() => this.resize()).observe(pane);
	}

	get visible() { return !this.pane.classList.contains('hidden'); }

	/// selects pictures (ids), or a page
	select(ids = [], page = null) {
		if (page === this.page && ids.length === this.selected.length && ids.every(id => this.selected.includes(id))) return;
		this.selected = ids;
		this.page = page;
		this.drawMarks();
		this.onSelect();
	}

	/// redraws everything; redrawPictures: the patches changed
	update(redrawPictures = true) {
		if (redrawPictures) this.cache.clear();
		if (this.pending) return;
		this.pending = true;
		requestAnimationFrame(() => {
			this.pending = false;
			this.render();
		});
	}

	// ---------- pages ----------

	resize() {
		if (!this.visible) return;
		if (this.framed) this.frame();
	}

	/// shows all the pages, in as many columns as makes them the biggest
	frame() {
		const w = this.pane.clientWidth, h = this.pane.clientHeight;
		if (!w || !h) return;
		const n = this.source().booklet.pages;
		const top = 24, bottom = 50; // px, title and help line
		let best = null;
		for (let cols = 1; cols <= n; ++cols) {
			const rows = Math.ceil(n / cols);
			const width = cols * (PAGE_W + PAGE_GAP) + PAGE_GAP, height = rows * (PAGE_H + PAGE_GAP) + PAGE_GAP / 2;
			const scale = Math.min(w / width, Math.max(50, h - top - bottom) / height);
			if (!best || scale > best.scale) best = { cols, width, scale };
		}
		this.cols = best.cols;
		this.view = { scale: best.scale, x: (w - best.width * best.scale) / 2 + PAGE_GAP * best.scale, y: top + PAGE_GAP / 2 * best.scale };
		this.framed = true;
		this.render();
	}

	/// top left corner of a page, mm
	origin(page) {
		return [(page % this.cols) * (PAGE_W + PAGE_GAP), Math.floor(page / this.cols) * (PAGE_H + PAGE_GAP)];
	}

	/// page at a point (mm), or null
	pageAt(x, y) {
		const col = Math.floor(x / (PAGE_W + PAGE_GAP)), row = Math.floor(y / (PAGE_H + PAGE_GAP));
		if (col < 0 || row < 0 || col >= this.cols) return null;
		const page = row * this.cols + col;
		const [ox, oy] = this.origin(page);
		return page < this.source().booklet.pages && x <= ox + PAGE_W && y <= oy + PAGE_H ? page : null;
	}

	/// position of a pointer event, mm
	position(event) {
		const r = this.svg.getBoundingClientRect();
		return [(event.clientX - r.left - this.view.x) / this.view.scale, (event.clientY - r.top - this.view.y) / this.view.scale];
	}

	// ---------- drawing ----------

	render() {
		if (!this.visible) return;
		const { booklet } = this.source();
		this.selected = this.selected.filter(id => booklet.getPicture(id));
		if (this.page >= booklet.pages) this.page = null;
		if (!this.cols || (this.framed && this.drawnPages !== booklet.pages)) {
			this.drawnPages = booklet.pages;
			return this.frame();
		}
		const m = booklet.margin;
		const pages = [], texts = [];
		for (let i = 0; i < booklet.pages; ++i) {
			const at = `transform="translate(${this.origin(i).join(' ')})"`;
			pages.push(`<g ${at}><rect class="page" width="${PAGE_W}" height="${PAGE_H}"/>` +
				`<rect class="margin" x="${m}" y="${m}" width="${PAGE_W - 2 * m}" height="${PAGE_H - 2 * m}"/>` +
				`<text class="name" x="${PAGE_W / 2}" y="${PAGE_H + 9}">${booklet.pageName(i)}</text></g>`);
			texts.push(`<g ${at}>${itemsSvg(booklet.pageItems(i))}</g>`);
		}
		this.sheets.innerHTML = pages.join('') +
			`<g class="pictures">${booklet.pictures.map(p => `<g data-picture="${p.id}">${this.pictureMarkup(p)}</g>`).join('')}</g>` +
			`<g class="texts" font-family="${PRINT_FONT}">${texts.join('')}</g>`;
		booklet.pictures.forEach(p => this.placePicture(p));
		this.applyView();
	}

	pictureMarkup(p) {
		let cached = this.cache.get(p.id);
		if (!cached || cached.w !== p.w || cached.h !== p.h) {
			const { faces, clip, labels } = pictureItems(this.source().graph, p, p.w / MM_PER_PX, p.h / MM_PER_PX);
			const drawing = itemsSvg(faces);
			cached = {
				w: p.w, h: p.h,
				markup: `<rect class="box" width="${p.w}" height="${p.h}"/><g transform="scale(${MM_PER_PX})">` +
					(clip ? `<svg x="${clip[0]}" y="${clip[1]}" width="${clip[2]}" height="${clip[3]}" viewBox="${clip.join(' ')}">${drawing}</svg>` : drawing) +
					calloutsSvg(labels, PRINT_FONT) + '</g>',
			};
			this.cache.set(p.id, cached);
		}
		return cached.markup;
	}

	element(p) { return this.sheets.querySelector(`[data-picture="${p.id}"]`); }

	placePicture(p) {
		const [ox, oy] = this.origin(p.page);
		this.element(p)?.setAttribute('transform', `translate(${ox + p.x} ${oy + p.y})`);
	}

	applyView() {
		const { x, y, scale } = this.view;
		this.sheets.setAttribute('transform', `translate(${x} ${y}) scale(${scale})`);
		this.drawMarks();
	}

	/// selection and pictures in the margins, in screen pixels
	drawMarks() {
		if (!this.visible || !this.cols) return;
		const { booklet } = this.source();
		const { x, y, scale } = this.view;
		const rect = (page, box, cls) => {
			const [ox, oy] = this.origin(page);
			return { x: x + (ox + box.x) * scale, y: y + (oy + box.y) * scale, w: box.w * scale, h: box.h * scale, cls };
		};
		const markup = r => `<rect class="${r.cls}" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}"/>`;
		const out = booklet.pictures.filter(p => booklet.inMargin(p)).map(p => markup(rect(p.page, p, 'crossing')));
		if (this.page !== null) out.push(markup(rect(this.page, { x: 0, y: 0, w: PAGE_W, h: PAGE_H }, 'selected')));
		const selected = booklet.pictures.filter(p => this.selected.includes(p.id));
		for (const p of selected) {
			const r = rect(p.page, p, booklet.inMargin(p) ? 'selected crossing' : 'selected');
			out.push(markup(r));
			if (selected.length === 1) out.push(...Object.entries(CORNERS).map(([name, [i, j]]) =>
				`<rect class="handle ${name}" data-corner="${name}" x="${r.x + i * r.w - HANDLE / 2}" y="${r.y + j * r.h - HANDLE / 2}" width="${HANDLE}" height="${HANDLE}"/>`));
		}
		if (this.band) out.push(markup(rect(0, this.band, 'band')));
		this.marks.innerHTML = out.join('');
	}

	// ---------- pointer ----------

	setupPointer() {
		const svg = this.svg;
		let drag = null; // {mode: 'move' | 'resize' | 'pan' | 'band', pictures, boxes (at the start), corner, x, y, at, moved}
		svg.addEventListener('contextmenu', e => e.preventDefault());
		svg.addEventListener('pointerdown', e => {
			if (drag) return;
			const { booklet } = this.source();
			const left = e.button === 0;
			const corner = left ? e.target.dataset.corner : undefined;
			const id = left ? e.target.closest('[data-picture]')?.dataset.picture : undefined;
			const picture = booklet.getPicture(corner ? this.selected[0] : Number(id));
			const mode = picture ? (corner ? 'resize' : 'move') : left && e.shiftKey ? 'band' : 'pan';
			let only = null; // picture selected alone by a click, when several are
			if (mode === 'move') {
				const included = this.selected.includes(picture.id);
				if (e.ctrlKey || e.metaKey || e.shiftKey) {
					this.select(included ? this.selected.filter(i => i !== picture.id) : [...this.selected, picture.id]);
					if (included) return;
				} else if (included) only = picture.id;
				else this.select([picture.id]);
			}
			const pictures = picture ? booklet.pictures.filter(p => this.selected.includes(p.id)) : [];
			drag = {
				mode, pictures, corner, left, only, id: e.pointerId, x: e.clientX, y: e.clientY, at: this.position(e), view: { ...this.view }, moved: false,
				boxes: pictures.map(({ page, x, y, w, h }) => ({ page, x, y, w, h })), before: this.selected,
			};
			try { svg.setPointerCapture(e.pointerId); } catch { /* the pointer is already up */ }
		});
		svg.addEventListener('pointermove', e => {
			if (!drag || e.pointerId !== drag.id) return;
			const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
			if (!drag.moved && Math.hypot(dx, dy) < DRAG_TOLERANCE) return;
			const first = !drag.moved;
			drag.moved = true;
			if (drag.mode === 'pan') {
				this.framed = false;
				Object.assign(this.view, { x: drag.view.x + dx, y: drag.view.y + dy });
				this.applyView();
				return;
			}
			if (drag.mode === 'band') {
				this.selectBand(drag.at, this.position(e), drag.before);
				return;
			}
			// the project may have been replaced, or a picture deleted, during the drag
			if (drag.pictures.some(p => this.source().booklet.getPicture(p.id) !== p)) { drag = null; return; }
			const [mx, my] = this.position(e).map((v, i) => v - drag.at[i]);
			if (drag.mode === 'move') this.movePictures(drag.pictures, drag.boxes, mx, my, first);
			else this.resizePicture(drag.pictures[0], drag.boxes[0], drag.corner, mx, my);
		});
		const end = e => {
			if (!drag || e.pointerId !== drag.id) return;
			const { mode, moved, pictures, left, only } = drag;
			drag = null;
			if (mode === 'band') {
				this.band = null;
				this.drawMarks();
			} else if (mode === 'pan') {
				if (!moved && left && e.type === 'pointerup') this.select([], this.pageAt(...this.position(e)));
			} else if (moved) {
				this.source().booklet.keepTogether(pictures);
				pictures.forEach(p => this.placePicture(p));
				this.drawMarks();
			} else if (only !== null && e.type === 'pointerup') this.select([only]);
		};
		svg.addEventListener('pointerup', end);
		svg.addEventListener('pointercancel', end);
		svg.addEventListener('wheel', e => {
			e.preventDefault();
			const [x, y] = this.position(e);
			const scale = clamp(this.view.scale * Math.pow(0.9, Math.sign(e.deltaY)), 0.1, 40);
			// the point under the pointer stays there
			this.view.x += x * (this.view.scale - scale);
			this.view.y += y * (this.view.scale - scale);
			this.view.scale = scale;
			this.framed = false;
			this.applyView();
		}, { passive: false });
	}

	/// adds to a selection the pictures touched by the rectangle between two points (mm)
	selectBand([x0, y0], [x1, y1], before) {
		const band = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
		this.band = band;
		const touched = this.source().booklet.pictures.filter(p => {
			const [ox, oy] = this.origin(p.page);
			const x = ox + p.x, y = oy + p.y;
			return x < band.x + band.w && x + p.w > band.x && y < band.y + band.h && y + p.h > band.y;
		});
		this.select([...new Set([...before, ...touched.map(p => p.id)])]);
		this.drawMarks();
	}

	/// moves pictures by (dx, dy) mm from their boxes at the start of the drag; each belongs to the page under its center
	movePictures(pictures, starts, dx, dy, first) {
		const { booklet } = this.source();
		if (first) {
			// in front of the others
			booklet.pictures = [...booklet.pictures.filter(p => !pictures.includes(p)), ...pictures];
			pictures.forEach(p => {
				const el = this.element(p);
				el.parentElement.append(el);
			});
		}
		pictures.forEach((p, i) => {
			const start = starts[i];
			const [sx, sy] = this.origin(start.page);
			const x = sx + start.x + dx, y = sy + start.y + dy;
			p.page = this.pageAt(x + p.w / 2, y + p.h / 2) ?? p.page;
			const [ox, oy] = this.origin(p.page);
			Object.assign(p, { x: x - ox, y: y - oy });
			this.placePicture(p);
		});
		this.drawMarks();
	}

	resizePicture(p, start, corner, dx, dy) {
		const [i, j] = CORNERS[corner];
		const right = start.x + start.w, bottom = start.y + start.h;
		if (i) p.w = clamp(start.w + dx, MIN_PICTURE, PAGE_W - start.x);
		else {
			p.x = clamp(start.x + dx, 0, right - MIN_PICTURE);
			p.w = right - p.x;
		}
		if (j) p.h = clamp(start.h + dy, MIN_PICTURE, PAGE_H - start.y);
		else {
			p.y = clamp(start.y + dy, 0, bottom - MIN_PICTURE);
			p.h = bottom - p.y;
		}
		this.redrawPicture(p);
	}

	/// draws a picture again, at most once per frame
	redrawPicture(p) {
		this.placePicture(p);
		this.drawMarks();
		if (this.redrawing) return;
		this.redrawing = true;
		requestAnimationFrame(() => {
			this.redrawing = false;
			const el = this.element(p);
			if (el) el.innerHTML = this.pictureMarkup(p);
		});
	}
}
