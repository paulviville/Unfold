import * as THREE from '../CMapJS/Libs/three.module.js';

/**
 * Unfolding of patches into the plane.
 *
 * Each face is laid out rigidly in its own plane, then hinged onto its parent
 * face along the shared edge. The mesh orientation is preserved, so the
 * resulting 2D layout shows the outside of the surface when viewed from +z;
 * seen from the inside, the layout is mirrored (x -> -x).
 */

/// side of the surface that is drawn, and so printed on
export const SIDES = ['outside', 'inside'];

const tmp = new THREE.Vector3();

function projectInFrame(p, origin, u, v) {
	tmp.subVectors(p, origin);
	return new THREE.Vector2(tmp.dot(u), tmp.dot(v));
}

/// Global numbering of the cut edges that will have to be glued.
export function computeEdgeNumbers(graph) {
	const mesh = graph.mesh;
	const numbers = new Array(mesh.nbEdges).fill(0);
	let k = 0;
	for (let e = 0; e < mesh.nbEdges; ++e) {
		const [f0, f1] = mesh.edgeFaces(e);
		if (f0 < 0 || f1 < 0) continue;
		if (graph.facePatch[f0] === null && graph.facePatch[f1] === null) continue;
		if (graph.isTreeEdge(e)) continue;
		numbers[e] = ++k;
	}
	return numbers;
}

/// Whether dart d (on a cut edge) carries the gluing flap of its edge.
export function hasFlap(graph, d) {
	const mesh = graph.mesh;
	const d2 = mesh.phi2(d);
	const g = mesh.faceOf(d2);
	if (g < 0) return false;                      // mesh border: nothing to glue
	if (graph.facePatch[g] === null) return true; // other side not unfolded yet
	const e = mesh.edgeOf(d);
	const flip = graph.flapFlip?.has(e) ?? false;
	return (d < d2) !== flip;
}

/// interior angle of the face of dart d at the start vertex of d
function cornerAngle(mesh, d) {
	const p = mesh.vertexPos(d);
	const next = mesh.vertexPos(mesh.phi1(d)).clone().sub(p);
	const prev = mesh.vertexPos(mesh.phi_1(d)).clone().sub(p);
	const angle = next.angleTo(prev);
	const reflex = next.cross(prev).dot(mesh.faceNormal[mesh.faceOf(d)]) < 0;
	return reflex ? 2 * Math.PI - angle : angle;
}

/**
 * Flap of edge a -> b. Once folded it lies on the face it is glued to, so its
 * sides are capped to the angles of that face at a and b, not to stick out.
 */
function flapPolygon(a, b, height, angleA, angleB) {
	const dir = new THREE.Vector2().subVectors(b, a);
	const len = dir.length();
	dir.divideScalar(len);
	const out = new THREE.Vector2(dir.y, -dir.x); // right side = outside of a CCW face
	let h = Math.min(height, len * 0.45);
	// inset of each side per unit of height
	const slope = Math.min(1, len * 0.3 / h);
	const cot = angle => 1 / Math.tan(Math.max(angle, 1e-3));
	const slopeA = angleA < Math.PI / 2 ? Math.max(slope, cot(angleA)) : slope;
	const slopeB = angleB < Math.PI / 2 ? Math.max(slope, cot(angleB)) : slope;
	// lower the flap rather than let its sides cross
	h = Math.min(h, len * 0.9 / (slopeA + slopeB));
	return [
		a.clone(),
		a.clone().addScaledVector(out, h).addScaledVector(dir, h * slopeA),
		b.clone().addScaledVector(out, h).addScaledVector(dir, -h * slopeB),
		b.clone(),
	];
}

function polygonCentroid(poly) {
	let area = 0;
	const c = new THREE.Vector2();
	for (let i = 0; i < poly.length; ++i) {
		const p = poly[i], q = poly[(i + 1) % poly.length];
		const cross = p.x * q.y - q.x * p.y;
		area += cross;
		c.x += (p.x + q.x) * cross;
		c.y += (p.y + q.y) * cross;
	}
	if (Math.abs(area) < 1e-12) {
		c.set(0, 0);
		poly.forEach(p => c.add(p));
		return c.divideScalar(poly.length);
	}
	return c.divideScalar(3 * area);
}

/**
 * Computes the 2D layout of a patch, in its local frame.
 * @param flapHeight flap height in mesh units
 * @param side see SIDES
 */
export function unfoldPatch(graph, patchId, edgeNumbers, flapHeight, side = 'outside') {
	const inside = side === 'inside';
	const mesh = graph.mesh;
	const order = graph.patchFaces(patchId);
	if (!order.length) return null;

	const dartPos = new Map(); // dart -> 2D position of its start vertex
	const faces = [];

	for (const f of order) {
		const darts = mesh.faceDarts(f);
		const n = mesh.faceNormal[f];
		let d0, origin2, u2;
		if (graph.faceParent[f] < 0) {
			d0 = darts[0];
			origin2 = new THREE.Vector2(0, 0);
			u2 = new THREE.Vector2(1, 0);
		} else {
			d0 = mesh.dartOfFaceOnEdge(f, graph.faceHinge[f]);
			const dp = mesh.phi2(d0); // parent dart: a -> b, d0: b -> a
			origin2 = dartPos.get(mesh.phi1(dp)).clone();
			u2 = dartPos.get(dp).clone().sub(origin2).normalize();
		}
		const v2 = new THREE.Vector2(-u2.y, u2.x);
		const origin = mesh.vertexPos(d0);
		const u = mesh.vertexPos(mesh.phi1(d0)).clone().sub(origin).normalize();
		const v = new THREE.Vector3().crossVectors(n, u).normalize();

		const poly = darts.map(d => {
			const local = projectInFrame(mesh.vertexPos(d), origin, u, v);
			const p = origin2.clone().addScaledVector(u2, local.x).addScaledVector(v2, local.y);
			dartPos.set(d, p);
			return p;
		});
		faces.push({ face: f, poly, darts });
	}

	// center the patch on its origin, so that it rotates around its middle
	const center = new THREE.Box2().setFromPoints([...dartPos.values()]).getCenter(new THREE.Vector2());
	dartPos.forEach(p => p.sub(center));

	if (inside) {
		dartPos.forEach(p => { p.x = -p.x; });
		faces.forEach(({ poly }) => poly.reverse()); // still CCW
	}

	// seen from outside, mountain when the mesh is convex along the edge of dart d; the opposite from inside
	const foldType = (d, f, g) => {
		const dir = mesh.vertexPos(mesh.phi1(d)).clone().sub(mesh.vertexPos(d));
		const convex = new THREE.Vector3().crossVectors(mesh.faceNormal[f], mesh.faceNormal[g]).dot(dir) >= 0;
		return convex !== inside ? 'mountain' : 'valley';
	};

	const folds = [];
	const cuts = [];
	for (const { face: f, darts } of faces) {
		for (const d of darts) {
			const e = mesh.edgeOf(d);
			// the face is on the left of a -> b
			const ends = [dartPos.get(d), dartPos.get(mesh.phi1(d))];
			const [a, b] = inside ? ends.reverse() : ends;
			const g = mesh.faceOf(mesh.phi2(d));
			if (g >= 0 && graph.isTreeEdge(e) && graph.facePatch[g] === patchId) {
				if (graph.faceParent[f] === g)
					folds.push({ a, b, e, type: foldType(d, f, g) });
				continue;
			}
			const border = g < 0;
			let flap = null;
			if (!border && hasFlap(graph, d)) {
				// angles of the opposite face g at the start and end of d
				const d2 = mesh.phi2(d);
				const angles = [cornerAngle(mesh, mesh.phi1(d2)), cornerAngle(mesh, d2)];
				if (inside) angles.reverse(); // like a and b
				flap = flapPolygon(a, b, flapHeight, ...angles);
			}
			// the flap folds along the edge like the faces it joins
			cuts.push({ a, b, e, d, f, number: edgeNumbers[e], border, flap, foldType: flap ? foldType(d, f, g) : null });
		}
	}

	const box = new THREE.Box2();
	faces.forEach(({ poly }) => poly.forEach(p => box.expandByPoint(p)));
	cuts.forEach(({ flap }) => flap && flap.forEach(p => box.expandByPoint(p)));

	const rootPoly = faces[0].poly;
	return {
		id: patchId,
		faces, folds, cuts, box,
		labelPos: polygonCentroid(rootPoly),
	};
}

export function unfoldAll(graph, flapHeight, side) {
	const numbers = computeEdgeNumbers(graph);
	return graph.patches.map(p => unfoldPatch(graph, p.id, numbers, flapHeight, side)).filter(Boolean);
}

/// Places patches without transform in rows so that they don't overlap.
export function autoArrange(graph, layouts, all = false) {
	const gap = graph.mesh.meanEdgeLength * 0.5;
	const todo = layouts.filter(l => all || !graph.getPatch(l.id).transform);
	if (!todo.length) return;

	// start below already placed patches
	let startY = 0;
	if (!all) {
		const placed = layouts.filter(l => !todo.includes(l));
		placed.forEach(l => {
			const box = transformedBox(l.box, graph.getPatch(l.id).transform);
			startY = Math.min(startY, box.min.y - gap);
		});
	}

	const totalArea = todo.reduce((s, l) => {
		const size = l.box.getSize(new THREE.Vector2());
		return s + (size.x + gap) * (size.y + gap);
	}, 0);
	const rowWidth = Math.max(Math.sqrt(totalArea) * 1.4, ...todo.map(l => l.box.getSize(new THREE.Vector2()).x));

	let x = 0, y = startY, rowHeight = 0;
	for (const l of todo) {
		const size = l.box.getSize(new THREE.Vector2());
		if (x > 0 && x + size.x > rowWidth) {
			x = 0;
			y -= rowHeight + gap;
			rowHeight = 0;
		}
		graph.getPatch(l.id).transform = { x: x - l.box.min.x, y: y - l.box.max.y, angle: 0 };
		x += size.x + gap;
		rowHeight = Math.max(rowHeight, size.y);
	}
}

/**
 * Mirrors the placement of the patches and of their numbers (x -> 2 * axis - x),
 * to go with layouts seen from the other side: the whole drawing is then
 * mirrored, so patches that didn't overlap still don't.
 */
export function mirrorPlacement(graph, axis) {
	for (const patch of graph.patches) {
		const t = patch.transform, l = patch.labels;
		if (t) patch.transform = { x: 2 * axis - t.x, y: t.y, angle: -t.angle };
		l.dx = -l.dx;
		l.anchor = l.anchor.replace(/left|right/, h => (h === 'left' ? 'right' : 'left'));
		// the reading direction along an edge is reversed
		l.edgeAlong = -l.edgeAlong;
		Object.values(patch.edgeLabels).forEach(o => { if (o.along !== null) o.along = -o.along; });
	}
}

export function applyTransform(p, t) {
	const c = Math.cos(t.angle), s = Math.sin(t.angle);
	return new THREE.Vector2(c * p.x - s * p.y + t.x, s * p.x + c * p.y + t.y);
}

function transformedBox(box, t) {
	const result = new THREE.Box2();
	[[box.min.x, box.min.y], [box.max.x, box.min.y], [box.min.x, box.max.y], [box.max.x, box.max.y]]
		.forEach(([x, y]) => result.expandByPoint(applyTransform(new THREE.Vector2(x, y), t)));
	return result;
}

/// Font sizes of a patch's labels, in mm
export function labelSizes(patch, fontSize) {
	return {
		edge: patch.labels.edgeSize ?? fontSize,
		patch: patch.labels.patchSize ?? fontSize * 1.8,
	};
}

/// key of one side of a cut edge (a face and one of its edges) in patch.edgeLabels
export const edgeKey = (face, edge) => `${face}:${edge}`;

/**
 * Effective settings (mm) of the number on one cut side: the per-edge
 * overrides of patch.edgeLabels (null = inherit), else the patch settings.
 */
export function edgeLabelSettings(patch, cut, fontSize) {
	const o = patch.edgeLabels?.[edgeKey(cut.f, cut.e)] ?? {};
	const l = patch.labels;
	return {
		size: o.size ?? l.edgeSize ?? fontSize,
		along: o.along ?? l.edgeAlong ?? 0,
		away: o.away ?? l.edgeAway ?? 0,
	};
}

/**
 * Placement of an edge number on edge a -> b of a layout face (CCW, so the
 * face is on the left of a -> b, y up). The text runs along a -> b, reading
 * from inside the face, centered on the edge with its baseline on it, then
 * shifted by `along` in the reading direction and `away` into the face
 * (same units as a, b).
 * @returns {baseline: center of the text baseline, dir: reading direction, normal: into the face}
 */
export function edgeLabelPlacement(a, b, along, away) {
	const dir = b.clone().sub(a).normalize();
	const normal = new THREE.Vector2(-dir.y, dir.x);
	const baseline = a.clone().add(b).multiplyScalar(0.5).addScaledVector(dir, along).addScaledVector(normal, away);
	return { baseline, dir, normal };
}

/**
 * Position of a patch number, in world (2D view) coordinates.
 * 'center' is the root face centroid; corner anchors put the label outside
 * the patch bounding box (flaps included), above or below the given corner.
 * The (dx, dy) offset is in mm, y up.
 * @param scale mm per mesh unit
 */
export function patchLabelPosition(layout, patch, text, sizeMM, scale) {
	const t = patch.transform;
	const { anchor, dx, dy } = patch.labels;
	const size = sizeMM / scale;
	let pos;
	if (anchor === 'center') {
		pos = applyTransform(layout.labelPos, t);
	} else {
		const box = new THREE.Box2();
		layout.faces.forEach(({ poly }) => poly.forEach(p => box.expandByPoint(applyTransform(p, t))));
		layout.cuts.forEach(({ flap }) => flap && flap.forEach(p => box.expandByPoint(applyTransform(p, t))));
		const halfWidth = text.length * 0.3 * size;
		const gap = size * 0.3;
		const [v, h] = anchor.split('-');
		pos = new THREE.Vector2(
			h === 'left' ? box.min.x + halfWidth : box.max.x - halfWidth,
			v === 'top' ? box.max.y + gap + size / 2 : box.min.y - gap - size / 2);
	}
	return pos.add(new THREE.Vector2(dx / scale, dy / scale));
}
