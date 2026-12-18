/**
 * Small toolkit for the sidebar: collapsible sections of labelled controls,
 * each bound to a getter and a setter.
 *
 * Every builder takes options {get, set, tip, visible(), enabled()} (plus its
 * own); `panel.refresh()` brings every control up to date with the app: its
 * value (unless it is being typed in), whether it is shown and enabled.
 * Sections and subsections take {visible(), enabled()} too, which apply to
 * all their controls, and prepare(), called before they refresh.
 */

export function h(tag, props = {}, ...children) {
	const e = Object.assign(document.createElement(tag), props);
	e.append(...children.filter(c => c !== null && c !== undefined && c !== false));
	return e;
}

/// number as shown: at most `digits` decimals, without trailing zeros
const format = (x, digits = 2) => Number.isFinite(x) ? String(+x.toFixed(digits)) : '';

/// choices as [label, value] pairs, from an array of values, an object label -> value, or pairs
function pairs(options) {
	if (typeof options === 'function') options = options();
	if (Array.isArray(options)) return options.map(o => Array.isArray(o) ? o : [String(o), o]);
	return Object.entries(options);
}

const same = (a, b) => String(a) === String(b);
const clamp = (x, min = -Infinity, max = Infinity) => Math.min(max, Math.max(min, x));

/// commits a text or number field: on Enter (then leaves it, the shortcuts work again) or when it is left
function onCommit(input, commit) {
	input.addEventListener('change', commit);
	input.addEventListener('keydown', e => {
		if (e.key === 'Enter') input.blur();
		if (e.key === 'Escape') { input.dataset.cancel = '1'; input.blur(); }
	});
}

// ---------- controls ----------

class Control {
	/// tag: label for a single input (clicking the name focuses it), div otherwise
	constructor(label, opts, field, tag = 'label') {
		this.opts = opts;
		this.inputs = [];
		this.el = h(tag, { className: 'row' + (label ? '' : ' wide') },
			label ? h('span', { className: 'name', textContent: label }) : null, field);
		if (opts.tip) this.el.title = opts.tip;
	}

	refresh(parentOn = true) {
		const { visible, enabled } = this.opts;
		this.el.hidden = !!visible && !visible();
		if (this.el.hidden) return;
		const on = parentOn && (!enabled || !!enabled());
		this.el.classList.toggle('disabled', !on);
		this.inputs.forEach(i => { i.disabled = !on; });
		this.update?.();
	}

	get typing() { return this.inputs.includes(document.activeElement); }
}

class NumberField extends Control {
	constructor(label, opts) {
		const input = h('input', { type: 'number', step: opts.step ?? 'any' });
		if (opts.min !== undefined) input.min = opts.min;
		if (opts.max !== undefined) input.max = opts.max;
		super(label, opts, h('span', { className: 'number' }, input, opts.unit && h('span', { className: 'unit', textContent: opts.unit })));
		this.input = input;
		this.inputs.push(input);
		onCommit(input, () => {
			const value = parseFloat(input.value);
			if (!input.dataset.cancel && Number.isFinite(value)) opts.set(clamp(value, opts.min, opts.max));
			delete input.dataset.cancel;
			this.update(true);
		});
	}

	update(force = false) {
		if (force || !this.typing) this.input.value = format(this.opts.get(), this.opts.digits);
	}
}

/// range and number field; live: set while dragging (otherwise once released)
class Slider extends Control {
	constructor(label, opts) {
		const { min, max, step = (max - min) / 100, live = true } = opts;
		const range = h('input', { type: 'range', min, max, step });
		const number = h('input', { type: 'number', step: 'any' });
		super(label, opts, h('span', { className: 'slider' }, range,
			h('span', { className: 'number' }, number, opts.unit && h('span', { className: 'unit', textContent: opts.unit }))));
		Object.assign(this, { range, number });
		this.inputs.push(range, number);
		range.addEventListener('input', () => {
			number.value = format(+range.value, opts.digits);
			if (live) opts.set(+range.value);
		});
		range.addEventListener('change', () => {
			if (!live) opts.set(+range.value);
			range.blur(); // the arrow keys and letters go to the shortcuts again
		});
		// typed values may go beyond the range of the slider
		onCommit(number, () => {
			const value = parseFloat(number.value);
			if (!number.dataset.cancel && Number.isFinite(value)) opts.set(clamp(value, opts.hardMin, opts.hardMax));
			delete number.dataset.cancel;
			this.update(true);
		});
	}

	update(force = false) {
		const value = this.opts.get();
		if (force || document.activeElement !== this.range) this.range.value = value;
		if (force || document.activeElement !== this.number) this.number.value = format(value, this.opts.digits);
	}
}

/// options: array of values, object label -> value, pairs [label, value], or a function returning one
class Select extends Control {
	constructor(label, opts) {
		const select = h('select');
		super(label, opts, select);
		this.select = select;
		this.inputs.push(select);
		this.values = [];
		select.addEventListener('change', () => {
			opts.set(this.values[select.selectedIndex]);
			select.blur();
		});
	}

	update() {
		const list = pairs(this.opts.options);
		const key = JSON.stringify(list);
		if (key !== this.key) {
			this.key = key;
			this.values = list.map(([, value]) => value);
			this.select.replaceChildren(...list.map(([label]) => h('option', { textContent: label })));
		}
		this.select.selectedIndex = this.values.findIndex(v => same(v, this.opts.get()));
	}
}

/// one button per choice, the current one pressed
class Segmented extends Control {
	constructor(label, opts) {
		const list = pairs(opts.options);
		const buttons = list.map(([name, value]) => {
			const b = h('button', { type: 'button', textContent: name });
			b.addEventListener('click', () => { opts.set(value); b.blur(); });
			return b;
		});
		super(label, opts, h('span', { className: 'segmented' }, ...buttons), 'div');
		this.values = list.map(([, value]) => value);
		this.buttons = buttons;
		this.inputs.push(...buttons);
	}

	update() {
		const current = this.opts.get();
		this.buttons.forEach((b, i) => b.setAttribute('aria-pressed', same(this.values[i], current)));
	}
}

class Toggle extends Control {
	constructor(label, opts) {
		const input = h('input', { type: 'checkbox', className: 'switch' });
		super(label, opts, input);
		this.input = input;
		this.inputs.push(input);
		input.addEventListener('change', () => { opts.set(input.checked); input.blur(); });
	}

	update() { this.input.checked = !!this.opts.get(); }
}

class ColorField extends Control {
	constructor(label, opts) {
		const input = h('input', { type: 'color' });
		const code = h('span', { className: 'code' });
		super(label, opts, h('span', { className: 'color' }, input, code));
		Object.assign(this, { input, code });
		this.inputs.push(input);
		input.addEventListener('input', () => opts.set(input.value));
	}

	update() {
		const value = this.opts.get() ?? '#ffffff';
		if (!this.typing) this.input.value = value;
		this.code.textContent = value;
	}
}

/// text committed on Enter or when left; Escape cancels. focus(): called when typing starts
class TextField extends Control {
	constructor(label, opts) {
		const input = h('input', { type: 'text', placeholder: opts.placeholder ?? '' });
		super(label, opts, input);
		this.input = input;
		this.inputs.push(input);
		input.addEventListener('focus', () => opts.focus?.());
		onCommit(input, () => {
			if (!input.dataset.cancel) opts.set(input.value);
			delete input.dataset.cancel;
			this.update(true);
		});
	}

	update(force = false) {
		if (force || !this.typing) this.input.value = this.opts.get() ?? '';
		if (typeof this.opts.placeholder === 'function') this.input.placeholder = this.opts.placeholder();
	}
}

/// three number fields side by side; get(axis), set(axis, value), enabled(axis) per field
class Vector extends Control {
	constructor(label, opts) {
		const axes = opts.axes ?? ['x', 'y', 'z'];
		const fields = axes.map(axis => {
			const input = h('input', { type: 'number', step: opts.step ?? 'any' });
			onCommit(input, () => {
				const value = parseFloat(input.value);
				if (!input.dataset.cancel && Number.isFinite(value)) opts.set(axis, clamp(value, opts.min, opts.max));
				delete input.dataset.cancel;
				this.update(true);
			});
			return { axis, input };
		});
		super(label, opts, h('span', { className: 'vector' },
			...fields.map(({ axis, input }) => h('span', { className: 'axis axis-' + axis }, h('i', { textContent: axis.toUpperCase() }), input)),
			opts.unit && h('span', { className: 'unit', textContent: opts.unit })), 'div');
		this.fields = fields;
		this.inputs.push(...fields.map(f => f.input));
	}

	refresh(parentOn = true) {
		super.refresh(parentOn);
		if (this.el.hidden || !this.opts.enabledAxis) return;
		this.fields.forEach(({ axis, input }) => { input.disabled ||= !this.opts.enabledAxis(axis); });
	}

	update(force = false) {
		for (const { axis, input } of this.fields)
			if (force || document.activeElement !== input) input.value = format(this.opts.get(axis), this.opts.digits);
	}
}

/// row of buttons: [{label, action, tip, enabled(), visible(), kind: 'primary' | 'danger'}]
class Buttons extends Control {
	constructor(list, opts = {}) {
		const buttons = list.map(spec => {
			const b = h('button', { type: 'button', textContent: spec.label, className: spec.kind ?? '' });
			if (spec.tip) b.title = spec.tip;
			b.addEventListener('click', () => { b.blur(); spec.action(); }); // Space stays a shortcut
			return { spec, b };
		});
		super(null, opts, h('span', { className: 'buttons' }, ...buttons.map(x => x.b)), 'div');
		this.buttons = buttons;
	}

	refresh(parentOn = true) {
		super.refresh(parentOn);
		if (this.el.hidden) return;
		const on = !this.el.classList.contains('disabled');
		for (const { spec, b } of this.buttons) {
			b.hidden = !!spec.visible && !spec.visible();
			b.disabled = !on || (!!spec.enabled && !spec.enabled());
		}
	}
}

/// line of text, empty: hidden
class Note extends Control {
	constructor(text, opts = {}) {
		super(null, opts, h('span', { className: 'note' }), 'div');
		this.text = text;
	}

	update() {
		const text = typeof this.text === 'function' ? this.text() : this.text;
		this.el.firstChild.textContent = text;
		this.el.hidden = !text;
	}
}

// ---------- groups of controls ----------

class Group {
	constructor(body, opts = {}) {
		this.body = body;
		this.opts = opts;
		this.items = [];
	}

	add(item) {
		this.body.append(item.el);
		this.items.push(item);
		return item;
	}

	number(label, opts) { return this.add(new NumberField(label, opts)); }
	slider(label, opts) { return this.add(new Slider(label, opts)); }
	select(label, opts) { return this.add(new Select(label, opts)); }
	segmented(label, opts) { return this.add(new Segmented(label, opts)); }
	toggle(label, opts) { return this.add(new Toggle(label, opts)); }
	color(label, opts) { return this.add(new ColorField(label, opts)); }
	text(label, opts) { return this.add(new TextField(label, opts)); }
	vector(label, opts) { return this.add(new Vector(label, opts)); }
	buttons(list, opts) { return this.add(new Buttons(list, opts)); }
	note(text, opts) { return this.add(new Note(text, opts)); }

	/// titled part of a section
	sub(title, opts = {}) {
		const el = h('div', { className: 'sub' }, h('div', { className: 'sub-title', textContent: title }));
		const group = new Group(el, opts);
		group.el = el;
		return this.add(group);
	}

	/// shown and enabled: see the options of the controls
	refresh(parentOn = true) {
		const { visible, enabled, prepare } = this.opts;
		if (this.el) this.el.hidden = !!visible && !visible();
		if (this.el?.hidden) return;
		prepare?.();
		const on = parentOn && (!enabled || !!enabled());
		for (const item of this.items) item.refresh(on);
	}
}

/// collapsible section; title and badge may be functions. Open or closed is remembered.
class Section extends Group {
	constructor(title, opts = {}) {
		const body = h('div', { className: 'body' });
		super(body, opts);
		this.title = title;
		const key = 'unfold.section.' + (opts.id ?? title);
		this.name = h('span', { className: 'title' });
		this.badge = h('span', { className: 'badge' });
		const header = h('button', { type: 'button', className: 'header' }, h('span', { className: 'chevron' }), this.name, this.badge);
		this.el = h('section', { className: 'section' }, header, body);
		this.open = (localStorage.getItem(key) ?? String(opts.open ?? true)) === 'true';
		header.addEventListener('click', () => {
			this.open = !this.open;
			localStorage.setItem(key, this.open);
			header.blur();
			this.refresh();
		});
	}

	refresh(parentOn = true) {
		const { visible, badge } = this.opts;
		this.el.hidden = !!visible && !visible();
		if (this.el.hidden) return;
		this.el.classList.toggle('closed', !this.open);
		this.name.textContent = typeof this.title === 'function' ? this.title() : this.title;
		this.badge.textContent = badge ? badge() : '';
		if (this.open) super.refresh(parentOn);
	}
}

export class Panel {
	constructor(parent) {
		this.el = h('div', { className: 'panel' });
		parent.append(this.el);
		this.sections = [];
	}

	section(title, opts) {
		const section = new Section(title, opts);
		this.el.append(section.el);
		this.sections.push(section);
		return section;
	}

	refresh() { this.sections.forEach(s => s.refresh()); }
}
