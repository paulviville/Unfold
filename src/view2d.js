import * as THREE from '../CMapJS/Libs/three.module.js';
import { unfoldAll, autoArrange, patchLabelSize, patchLabelPosition, edgeLabelPlacement, edgeLabelSettings, edgeKey } from './unfold.js';
import { usedPages, cellRange } from './pageGrid.js';
import { WHITE } from './patchGraph.js';

function makeLabel(text, height, color = '#000000', bold = false) {
	const fontPx = 64;
	const canvas = document.createElement('canvas');
	const ctx = canvas.getContext('2d');
	const font = `${bold ? 'bold ' : ''}${fontPx}px Arial, sans-serif`;
	ctx.font = font;
	canvas.width = Math.ceil(ctx.measureText(text).width) + 16;
	canvas.height = fontPx + 16;
	ctx.font = font;
	ctx.fillStyle = color;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, canvas.width / 2, canvas.height / 2);
	const texture = new THREE.CanvasTexture(canvas);
	texture.minFilter = THREE.LinearFilter;
	const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
	const h = height * canvas.height / fontPx;
	sprite.scale.set(h * canvas.width / canvas.height, h, 1);
	sprite.renderOrder = 10;
	return sprite;
}

function segmentsGeometry(segments) {
	const pos = [];
	segments.forEach(({ a, b }) => pos.push(a.x, a.y, 0, b.x, b.y, 0));
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	return geometry;
}

function polygonsGeometry(polys, z = 0) {
	const pos = [];
	polys.forEach(poly => {
		for (let i = 2; i < poly.length; ++i)
			[poly[0], poly[i - 1], poly[i]].forEach(p => pos.push(p.x, p.y, z));
	});
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	return geometry;
}

function disposeObject(obj) {
	obj.traverse(o => {
		o.geometry?.dispose();
		o.material?.map?.dispose();
		o.material?.dispose();
	});
}

/**
 * 2D view of the unfolded patches. Each patch is a group whose position and
 * z-rotation mirror patch.transform.
 */
export class View2D {
	constructor() {
		this.root = new THREE.Group();
		this.pages = new THREE.Group(); // page grid, behind the patches
		this.root.add(this.pages);
		this.groups = new Map(); // patch id -> group
		this.patchLabels = new Map(); // patch id -> sprite (in world space, unrotated)
		this.showLabels = true;
		this.selectedEdge = null; // {patchId, key}: highlighted edge number
		this.selection = new Set(); // ids of the selected patches: green outline
		this.crossing = new Set();  // ids of the patches spanning several pages: red outline
	}

	/// options: {flapHeight (mesh units), fontSize (mm), scale (mm per mesh unit), side (outside | inside)}
	rebuild(graph, options) {
		this.graph = graph;
		this.options = options;
		this.clear();

		const layouts = unfoldAll(graph, options.flapHeight, options.side);
		autoArrange(graph, layouts);
		this.layouts = new Map(layouts.map(l => [l.id, l]));

		const unit = options.fontSize / options.scale;
		for (const layout of layouts) {
			const patch = graph.getPatch(layout.id);
			const group = new THREE.Group();
			group.userData.patchId = layout.id;

			const faces = new THREE.Mesh(
				polygonsGeometry(layout.faces.map(f => f.poly)),
				new THREE.MeshBasicMaterial({ color: options.fill === 'colouring' ? patch.paint ?? WHITE : WHITE, side: THREE.DoubleSide }));
			faces.userData.patchId = layout.id;
			group.add(faces);

			const flaps = layout.cuts.filter(c => c.flap).map(c => c.flap);
			if (flaps.length) {
				const flapMesh = new THREE.Mesh(polygonsGeometry(flaps, -0.001),
					new THREE.MeshBasicMaterial({ color: 0xeeeeee, side: THREE.DoubleSide }));
				flapMesh.userData.patchId = layout.id;
				group.add(flapMesh);
				const outline = [];
				flaps.forEach(f => { for (let i = 0; i < 3; ++i) outline.push({ a: f[i], b: f[i + 1] }); });
				group.add(new THREE.LineSegments(segmentsGeometry(outline), new THREE.LineBasicMaterial({ color: 0x777777 })));
			}

			const folds = new THREE.LineSegments(segmentsGeometry(layout.folds),
				new THREE.LineDashedMaterial({ color: 0x444444, dashSize: unit * 0.4, gapSize: unit * 0.3 }));
			folds.computeLineDistances();
			group.add(folds);
			const cuts = new THREE.LineSegments(segmentsGeometry(layout.cuts), new THREE.LineBasicMaterial({ color: 0x000000 }));
			cuts.name = 'cuts';
			cuts.renderOrder = 1;
			group.add(cuts);

			const labels = new THREE.Group();
			labels.name = 'labels';
			for (const cut of layout.cuts) {
				if (!cut.number) continue;
				const len = cut.a.distanceTo(cut.b);
				const s = edgeLabelSettings(patch, cut, options.fontSize);
				const size = Math.min(s.size / options.scale, len * 0.5);
				const key = edgeKey(cut.f, cut.e);
				const selected = this.selectedEdge?.patchId === layout.id && this.selectedEdge.key === key;
				const label = makeLabel(String(cut.number), size, selected ? '#ff6600' : '#222222', selected);
				const { baseline, normal } = edgeLabelPlacement(cut.a, cut.b, s.along / options.scale, s.away / options.scale);
				if (selected) {
					const line = new THREE.LineSegments(segmentsGeometry([cut]), new THREE.LineBasicMaterial({ color: 0xff6600, depthTest: false }));
					line.renderOrder = 5;
					group.add(line);
				}
				// sprites don't rotate: center them half a digit height above the baseline
				const p = baseline.addScaledVector(normal, size * 0.36);
				label.position.set(p.x, p.y, 0.01);
				labels.add(label);
			}
			labels.visible = this.showLabels;
			group.add(labels);

			const t = patch.transform;
			group.position.set(t.x, t.y, 0);
			group.rotation.z = t.angle;
			this.groups.set(layout.id, group);
			this.root.add(group);
			this.updateOutline(layout.id);

			const patchLabel = makeLabel(graph.patchLabel(layout.id), patchLabelSize(patch, options.fontSize) / options.scale, '#000000', true);
			patchLabel.visible = this.showLabels;
			this.patchLabels.set(layout.id, patchLabel);
			this.root.add(patchLabel);
			this.updatePatchLabel(layout.id);
		}
	}

	clear() {
		this.groups.forEach(g => { this.root.remove(g); disposeObject(g); });
		this.groups.clear();
		this.patchLabels.forEach(s => { this.root.remove(s); disposeObject(s); });
		this.patchLabels.clear();
	}

	setLabelsVisible(visible) {
		this.showLabels = visible;
		this.groups.forEach(g => { g.getObjectByName('labels').visible = visible; });
		this.patchLabels.forEach(s => { s.visible = visible; });
	}

	/// writes group placement back into the patch
	syncTransform(group) {
		const patch = this.graph.getPatch(group.userData.patchId);
		patch.transform = { x: group.position.x, y: group.position.y, angle: group.rotation.z };
		this.updatePatchLabel(patch.id);
	}

	/// places the patch number according to the patch transform and label settings
	updatePatchLabel(id) {
		const sprite = this.patchLabels.get(id);
		if (!sprite) return;
		const patch = this.graph.getPatch(id);
		const text = this.graph.patchLabel(id);
		const size = patchLabelSize(patch, this.options.fontSize);
		const p = patchLabelPosition(this.layouts.get(id), patch, text, size, this.options.scale);
		sprite.position.set(p.x, p.y, 0.02);
	}

	pickPatch(raycaster) {
		const meshes = [];
		this.groups.forEach(g => g.children.forEach(c => c.isMesh && meshes.push(c)));
		const hit = raycaster.intersectObjects(meshes)[0];
		return hit ? hit.object.userData.patchId : null;
	}

	/// nearest cut edge (between two faces) to a world point on the z=0 plane
	pickCut(point) {
		return this.pickCutSide(point)?.cut.e ?? -1;
	}

	/// nearest numbered cut side to a world point: {patchId, cut} or null
	pickCutSide(point) {
		let best = null;
		const closest = new THREE.Vector2();
		this.groups.forEach((group, id) => {
			const local = group.worldToLocal(point.clone());
			const p = new THREE.Vector2(local.x, local.y);
			for (const cut of this.layouts.get(id).cuts) {
				if (cut.border) continue;
				const ab = cut.b.clone().sub(cut.a);
				const t = THREE.MathUtils.clamp(p.clone().sub(cut.a).dot(ab) / ab.lengthSq(), 0, 1);
				closest.copy(cut.a).addScaledVector(ab, t);
				// a cut inside a patch has two sides: prefer the face under the point
				const inside = ab.cross(p.clone().sub(cut.a)) > 0;
				const dist = closest.distanceTo(p) - (inside ? ab.length() * 0.02 : 0);
				if (dist < ab.length() * 0.15 && (!best || dist < best.dist))
					best = { dist, patchId: id, cut };
			}
		});
		return best;
	}

	/**
	 * Draws the page grid: used pages as white sheets with their number, the
	 * neighbouring cells as a light grid.
	 * @param boxes print-mm boxes of the patches
	 */
	setPageGrid(spec, scale, boxes) {
		this.pages.children.slice().forEach(c => { this.pages.remove(c); disposeObject(c); });
		if (!spec) return;
		const used = usedPages(boxes, spec);

		// extent: every used cell plus one around (at least cell 0, 0)
		let c0 = 0, c1 = 0, r0 = 0, r1 = 0;
		boxes.forEach(b => {
			const r = cellRange(b, spec);
			c0 = Math.min(c0, r.c0); c1 = Math.max(c1, r.c1);
			r0 = Math.min(r0, r.r0); r1 = Math.max(r1, r.r1);
		});
		c0--; c1++; r0--; r1++;

		// cell corner (row, col) in world units
		const at = (r, c) => new THREE.Vector2(c * spec.pw / scale, -r * spec.ph / scale);

		const sheets = used.map(({ row, col }) => [at(row, col), at(row, col + 1), at(row + 1, col + 1), at(row + 1, col)]);
		if (sheets.length) {
			const mesh = new THREE.Mesh(polygonsGeometry(sheets.map(s => s.slice().reverse()), -0.01),
				new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
			mesh.name = 'sheets';
			this.pages.add(mesh);
		}

		const grid = [];
		for (let r = r0; r <= r1 + 1; ++r) grid.push({ a: at(r, c0), b: at(r, c1 + 1) });
		for (let c = c0; c <= c1 + 1; ++c) grid.push({ a: at(r0, c), b: at(r1 + 1, c) });
		const lines = new THREE.LineSegments(segmentsGeometry(grid),
			new THREE.LineDashedMaterial({ color: 0x8899bb, dashSize: 4 / scale, gapSize: 3 / scale }));
		lines.computeLineDistances();
		lines.position.z = -0.005;
		this.pages.add(lines);

		const labelSize = Math.min(spec.pw, spec.ph) * 0.04 / scale;
		for (const { row, col, n } of used) {
			const label = makeLabel(`${spec.format} p.${n}`, labelSize, '#8899bb', true);
			const p = at(row, col);
			label.position.set(p.x + label.scale.x / 2 + labelSize * 0.3, p.y - labelSize, -0.004);
			label.material.depthTest = true;
			label.renderOrder = 0;
			this.pages.add(label);
		}
	}

	/// outlines in red the patches that span several pages
	setCrossing(ids) {
		this.crossing = ids;
		this.groups.forEach((_, id) => this.updateOutline(id));
	}

	/// outlines in green the selected patches
	setSelection(ids) {
		this.selection = new Set(ids);
		this.groups.forEach((_, id) => this.updateOutline(id));
	}

	/// selected: green, or orange when it also spans several pages; spanning several pages: red
	updateOutline(id) {
		const group = this.groups.get(id);
		if (!group) return;
		const selected = this.selection.has(id), crossing = this.crossing.has(id);
		const cuts = group.getObjectByName('cuts');
		cuts.material.color.set(selected ? (crossing ? 0xff8800 : 0x00c000) : crossing ? 0xdd0000 : 0x000000);
		cuts.material.depthTest = !selected; // over the neighbouring patches
	}

	/// ids of the patches whose box meets a rectangle of the z=0 plane (world units)
	patchesInRect(x0, y0, x1, y1) {
		const rect = new THREE.Box3(new THREE.Vector3(Math.min(x0, x1), Math.min(y0, y1), -1), new THREE.Vector3(Math.max(x0, x1), Math.max(y0, y1), 1));
		const ids = [];
		this.groups.forEach((group, id) => {
			const box = new THREE.Box3();
			group.children.forEach(c => { if (c.isMesh) box.expandByObject(c); });
			if (!box.isEmpty() && box.intersectsBox(rect)) ids.push(id);
		});
		return ids;
	}

	/// center of the boxes of some patches (world)
	center(ids) {
		const box = new THREE.Box3();
		ids.forEach(id => this.groups.get(id)?.children.forEach(c => { if (c.isMesh) box.expandByObject(c); }));
		return box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
	}

	bounds() {
		const box = new THREE.Box3();
		this.groups.forEach(g => box.expandByObject(g));
		const sheets = this.pages.getObjectByName('sheets');
		if (sheets) box.expandByObject(sheets);
		return box;
	}
}
