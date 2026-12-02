import * as THREE from '../CMapJS/Libs/three.module.js';

/**
 * Trackball camera controls: unlike orbit controls there is no fixed "up",
 * the view turns freely in any direction (the camera's up vector turns too).
 *
 *  - left drag: rotate around the target
 *  - right / middle drag: pan
 *  - wheel: zoom
 *
 * Same surface as OrbitControls where the app uses it: target, enabled,
 * update(), 'change' events.
 */
export class TrackballControls extends THREE.EventDispatcher {
	constructor(camera, domElement) {
		super();
		this.camera = camera;
		this.domElement = domElement;
		this.target = new THREE.Vector3();
		this.enabled = true;
		this.rotateSpeed = 3;   // radians per pane height
		this.zoomSpeed = 1;

		let drag = null; // {mode, x, y}
		// the drag belongs to the controls: no browser panning / scrolling (touch, pen),
		// no text selection, no native drag and drop
		domElement.style.touchAction = 'none';
		domElement.style.userSelect = 'none';
		domElement.addEventListener('dragstart', e => e.preventDefault());
		domElement.addEventListener('contextmenu', e => e.preventDefault());
		domElement.addEventListener('pointerdown', e => {
			if (!this.enabled) return;
			drag = { mode: e.button === 0 ? 'rotate' : 'pan', x: e.clientX, y: e.clientY, id: e.pointerId };
			try { domElement.setPointerCapture(e.pointerId); } catch { /* moves are tracked on the window anyway */ }
		});
		// tracked on the window: the drag goes on outside the element, and when the
		// content under the pointer is replaced (the SVG view redraws on every move)
		window.addEventListener('pointermove', e => {
			if (!drag || e.pointerId !== drag.id || !this.enabled) return;
			const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
			drag.x = e.clientX;
			drag.y = e.clientY;
			if (drag.mode === 'rotate') this.rotate(dx, dy);
			else this.pan(dx, dy);
		});
		const end = e => {
			if (!drag || e.pointerId !== drag.id) return;
			try { domElement.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
			drag = null;
		};
		window.addEventListener('pointerup', end);
		window.addEventListener('pointercancel', end);
		domElement.addEventListener('wheel', e => {
			if (!this.enabled) return;
			e.preventDefault();
			this.zoom(Math.pow(0.95, -Math.sign(e.deltaY) * this.zoomSpeed));
		}, { passive: false });
	}

	get height() { return this.domElement.clientHeight || 1; }

	/// turns the view by a screen drag of (dx, dy) pixels
	rotate(dx, dy) {
		const angle = Math.hypot(dx, dy) / this.height * this.rotateSpeed;
		if (!angle) return;
		const camera = this.camera;
		const eye = camera.position.clone().sub(this.target);
		const up = camera.up.clone().normalize();
		const right = new THREE.Vector3().crossVectors(up, eye).normalize();
		// the scene follows the pointer: rotate the camera the opposite way
		const move = up.clone().multiplyScalar(-dy).add(right.multiplyScalar(dx)).normalize(); // screen y points down
		const axis = new THREE.Vector3().crossVectors(move, eye).normalize();
		const q = new THREE.Quaternion().setFromAxisAngle(axis, angle);
		eye.applyQuaternion(q);
		camera.up.applyQuaternion(q);
		camera.position.copy(this.target).add(eye);
		this.update();
	}

	pan(dx, dy) {
		const camera = this.camera;
		const eye = camera.position.clone().sub(this.target);
		// world units per pixel at the target distance
		const unit = 2 * eye.length() * Math.tan((camera.fov ?? 45) * Math.PI / 360) / this.height;
		const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
		const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
		const offset = right.multiplyScalar(-dx * unit).add(up.multiplyScalar(dy * unit));
		camera.position.add(offset);
		this.target.add(offset);
		this.update();
	}

	/// factor < 1 moves closer
	zoom(factor) {
		const eye = this.camera.position.clone().sub(this.target).multiplyScalar(factor);
		this.camera.position.copy(this.target).add(eye);
		this.update();
	}

	/// looks at the target from direction `dir` (unit, from the target), with the given up
	align(dir, up) {
		const dist = this.camera.position.distanceTo(this.target);
		this.camera.position.copy(this.target).addScaledVector(dir, dist);
		this.camera.up.copy(up);
		this.update();
	}

	update() {
		// keep up orthogonal to the view direction
		const eye = this.camera.position.clone().sub(this.target).normalize();
		const up = this.camera.up;
		up.addScaledVector(eye, -up.dot(eye));
		if (up.lengthSq() < 1e-12) up.set(0, 1, 0).addScaledVector(eye, -eye.y);
		up.normalize();
		this.camera.lookAt(this.target);
		this.camera.updateMatrixWorld();
		this.dispatchEvent({ type: 'change' });
	}
}
