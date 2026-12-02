import * as THREE from '../CMapJS/Libs/three.module.js';

/**
 * Screen-space axis gizmo, drawn in a corner of a pane: the X / Y / Z axes of
 * the object (red / green / blue, negative axes as plain dots), as seen from
 * the camera. Clicking an axis end looks at the object along that axis.
 */
const AXES = [
	{ name: 'X', dir: new THREE.Vector3(1, 0, 0), color: '#e8413c' },
	{ name: 'Y', dir: new THREE.Vector3(0, 1, 0), color: '#6cc13a' },
	{ name: 'Z', dir: new THREE.Vector3(0, 0, 1), color: '#3d7fe8' },
];
const SIZE = 90, R = 30, C = SIZE / 2;

export class AxisGizmo {
	/**
	 * @param pane container element
	 * @param camera camera of the pane
	 * @param objectQuaternion () => THREE.Quaternion: orientation of the object's axes in the world
	 * @param onAlign (dir, up): called with world vectors when an axis is clicked
	 */
	constructor(pane, camera, objectQuaternion, onAlign) {
		this.camera = camera;
		this.objectQuaternion = objectQuaternion;
		this.el = document.createElement('div');
		this.el.className = 'axis-gizmo';
		pane.append(this.el);
		this.el.addEventListener('pointerdown', e => e.stopPropagation());
		this.el.addEventListener('click', e => {
			const axis = e.target.closest('[data-axis]')?.dataset.axis;
			if (!axis) return;
			const q = this.objectQuaternion();
			const i = 'XYZ'.indexOf(axis[1]);
			const dir = AXES[i].dir.clone().multiplyScalar(axis[0] === '-' ? -1 : 1).applyQuaternion(q);
			// up: object Z, or object Y when looking along Z
			const up = (i === 2 ? AXES[1].dir : AXES[2].dir).clone().applyQuaternion(q);
			onAlign(dir, up);
		});
	}

	update() {
		const toView = this.camera.quaternion.clone().invert().multiply(this.objectQuaternion());
		const items = [];
		for (const { name, dir, color } of AXES) {
			for (const sign of [1, -1]) {
				const d = dir.clone().multiplyScalar(sign).applyQuaternion(toView);
				items.push({ name, color, sign, x: C + d.x * R, y: C - d.y * R, z: d.z });
			}
		}
		items.sort((a, b) => a.z - b.z); // back first
		const parts = [`<circle cx="${C}" cy="${C}" r="${R + 12}" class="bg"/>`];
		for (const it of items) {
			const id = (it.sign > 0 ? '+' : '-') + it.name;
			const title = `<title>view from ${id}</title>`;
			if (it.sign > 0) {
				parts.push(`<line x1="${C}" y1="${C}" x2="${it.x.toFixed(1)}" y2="${it.y.toFixed(1)}" stroke="${it.color}" stroke-width="2.5"/>`);
				parts.push(`<g data-axis="${id}" class="axis">${title}<circle cx="${it.x.toFixed(1)}" cy="${it.y.toFixed(1)}" r="8" fill="${it.color}"/>` +
					`<text x="${it.x.toFixed(1)}" y="${(it.y + 3.5).toFixed(1)}">${it.name}</text></g>`);
			} else {
				parts.push(`<g data-axis="${id}" class="axis">${title}<circle cx="${it.x.toFixed(1)}" cy="${it.y.toFixed(1)}" r="5" fill="#fff" stroke="${it.color}" stroke-width="1.5"/></g>`);
			}
		}
		this.el.innerHTML = `<svg width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">${parts.join('')}</svg>`;
	}
}
