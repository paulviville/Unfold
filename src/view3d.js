import * as THREE from '../CMapJS/Libs/three.module.js';

import { WHITE } from './patchGraph.js';

const UNASSIGNED_COLOR = new THREE.Color(0xc8c8c8);
const PAINT_REST_COLOR = new THREE.Color(0x8c8c8c); // colouring: faces in no patch, darker than white patches
const OUTLINE_COLOR = 0x1a1a1a;   // colouring: patch outlines
const EDGE_COLOR = 0x333333, PAINT_EDGE_COLOR = 0xb4b4b4;
const HOVER_COLOR = 0xffcc00;
const DELETE_COLOR = 0xff2020;
const SELECTION_COLOR = 0x00ff40; // outline of the selected patches
const UP = new THREE.Vector3(0, 1, 0);

/// Instanced unit cylinders, one per segment
function makeSegments(segments, radius, material) {
	const geometry = new THREE.CylinderBufferGeometry(1, 1, 1, 8);
	const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, segments.length));
	mesh.count = segments.length;
	const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), dir = new THREE.Vector3();
	segments.forEach(({ a, b, color }, i) => {
		dir.subVectors(b, a);
		const len = dir.length();
		q.setFromUnitVectors(UP, dir.divideScalar(len || 1));
		s.set(radius, len, radius);
		m.compose(a.clone().add(b).multiplyScalar(0.5), q, s);
		mesh.setMatrixAt(i, m);
		mesh.setColorAt(i, color);
	});
	return mesh;
}

function makeSpheres(points, material) {
	const geometry = new THREE.SphereBufferGeometry(1, 16, 12);
	const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, points.length));
	mesh.count = points.length;
	const m = new THREE.Matrix4();
	points.forEach(({ p, r, color }, i) => {
		m.makeScale(r, r, r).setPosition(p);
		mesh.setMatrixAt(i, m);
		mesh.setColorAt(i, color);
	});
	return mesh;
}

function disposeObject(obj) {
	obj.traverse(o => {
		o.geometry?.dispose();
		if (o.material && !o.material.shared) o.material.dispose();
	});
}

/**
 * 3D view of the mesh, coloured by patch, with the skeleton graph on top.
 * In colouring mode (paintMode), the faces show the printed colours of the
 * patches (white by default) and the patch outlines instead of the skeleton.
 */
export class View3D {
	constructor() {
		// root: pivot placed at the mesh center, carries the user rotation
		// content: mesh coordinates (offset so that the center sits on the pivot)
		this.root = new THREE.Group();
		this.content = new THREE.Group();
		this.root.add(this.content);
		this.skeletonMaterial = new THREE.MeshLambertMaterial();
		this.skeletonMaterial.shared = true;
		this.showSkeleton = true;
		this.selectionMaterial = new THREE.MeshBasicMaterial({ color: SELECTION_COLOR });
		this.selectionMaterial.shared = true;
		this.selected = new Set(); // ids of the selected patches
		this.paintMode = false;
		this.outlineMaterial = new THREE.MeshBasicMaterial({ color: OUTLINE_COLOR });
		this.outlineMaterial.shared = true;
	}

	setPaintMode(on) {
		if (on === this.paintMode) return;
		this.paintMode = on;
		if (this.mesh) {
			this.edges.material.color.set(on ? PAINT_EDGE_COLOR : EDGE_COLOR);
			this.update();
		}
	}

	setModel(mesh, graph) {
		this.mesh = mesh;
		this.graph = graph;
		this.content.children.slice().forEach(c => { this.content.remove(c); disposeObject(c); });
		const center = mesh.bbox.getCenter(new THREE.Vector3());
		this.root.position.copy(center);
		this.content.position.copy(center).negate();

		// faces: triangle fans, non indexed, flat normals
		const positions = [], normals = [];
		this.triFace = [];
		for (let f = 0; f < mesh.nbFaces; ++f) {
			const pts = mesh.faceDarts(f).map(d => mesh.vertexPos(d));
			const n = mesh.faceNormal[f];
			for (let i = 2; i < pts.length; ++i) {
				for (const p of [pts[0], pts[i - 1], pts[i]]) {
					positions.push(p.x, p.y, p.z);
					normals.push(n.x, n.y, n.z);
				}
				this.triFace.push(f);
			}
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
		geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(positions.length), 3));
		this.faces = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({
			vertexColors: true,
			side: THREE.DoubleSide,
			polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
		}));
		this.content.add(this.faces);

		// edges
		const edgePos = [];
		mesh.edgeDart.forEach(d => {
			const a = mesh.vertexPos(d), b = mesh.vertexPos(mesh.phi1(d));
			edgePos.push(a.x, a.y, a.z, b.x, b.y, b.z);
		});
		const edgeGeometry = new THREE.BufferGeometry();
		edgeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(edgePos, 3));
		this.edges = new THREE.LineSegments(edgeGeometry, new THREE.LineBasicMaterial({ color: this.paintMode ? PAINT_EDGE_COLOR : EDGE_COLOR }));
		this.content.add(this.edges);

		// hover highlight
		this.hover = new THREE.Group();
		this.content.add(this.hover);

		this.skeleton = new THREE.Group();
		this.content.add(this.skeleton);

		this.selection = new THREE.Group();
		this.content.add(this.selection);

		this.outlines = new THREE.Group(); // colouring mode
		this.content.add(this.outlines);

		this.offset = mesh.size * 0.004;
		this.update();
	}

	update() {
		this.updateColors();
		this.updateSkeleton();
		this.updateOutlines();
		this.updateSelection();
	}

	/// colouring mode: the edges between two patches, or between a patch and the rest
	updateOutlines() {
		this.outlines.children.slice().forEach(c => { this.outlines.remove(c); disposeObject(c); });
		if (!this.paintMode) return;
		const { mesh, graph } = this;
		const color = new THREE.Color(OUTLINE_COLOR);
		const segments = [];
		mesh.edgeDart.forEach((d, e) => {
			const faces = mesh.edgeFaces(e);
			const [p0, p1] = faces.map(f => (f >= 0 ? graph.facePatch[f] : null));
			if (p0 === p1 || (p0 === null && p1 === null)) return;
			// lifted a little out of the faces, over the thin edges
			const n = faces.filter(f => f >= 0).reduce((s, f) => s.add(mesh.faceNormal[f]), new THREE.Vector3()).normalize();
			const lift = n.multiplyScalar(this.offset * 0.3);
			segments.push({ a: mesh.vertexPos(d).clone().add(lift), b: mesh.vertexPos(mesh.phi1(d)).clone().add(lift), color });
		});
		if (segments.length) this.outlines.add(makeSegments(segments, mesh.meanEdgeLength * 0.012, this.outlineMaterial));
	}

	/// ids: the selected patches, outlined in bright green
	setSelection(ids) {
		this.selected = new Set(ids);
		if (this.mesh) this.updateSelection();
	}

	updateSelection() {
		this.selection.children.slice().forEach(c => { this.selection.remove(c); disposeObject(c); });
		const { mesh, graph } = this;
		const color = new THREE.Color(SELECTION_COLOR);
		const segments = [];
		for (const id of this.selected) {
			if (!graph.getPatch(id)) continue;
			for (const f of graph.patchFaces(id)) for (const d of mesh.faceDarts(f)) {
				const g = mesh.faceOf(mesh.phi2(d));
				if (g >= 0 && graph.facePatch[g] === id) continue; // inside the patch
				// pushed a little out of the face, over the black edges
				const lift = mesh.faceNormal[f].clone().multiplyScalar(this.offset * 0.5);
				segments.push({ a: mesh.vertexPos(d).clone().add(lift), b: mesh.vertexPos(mesh.phi1(d)).clone().add(lift), color });
			}
		}
		if (segments.length) this.selection.add(makeSegments(segments, mesh.meanEdgeLength * 0.025, this.selectionMaterial));
	}

	faceColor(f) {
		const id = this.graph.facePatch[f];
		if (this.paintMode) return id === null ? PAINT_REST_COLOR : new THREE.Color(this.graph.getPatch(id).paint ?? WHITE);
		return id === null ? UNASSIGNED_COLOR : new THREE.Color(this.graph.getPatch(id).color);
	}

	updateColors() {
		const colors = this.faces.geometry.attributes.color;
		this.triFace.forEach((f, t) => {
			const c = this.faceColor(f);
			for (let k = 0; k < 3; ++k) colors.setXYZ(3 * t + k, c.r, c.g, c.b);
		});
		colors.needsUpdate = true;
	}

	nodePosition(f) {
		return this.mesh.faceCenter[f].clone().addScaledVector(this.mesh.faceNormal[f], this.offset);
	}

	hingePosition(e) {
		const [f0, f1] = this.mesh.edgeFaces(e);
		const n = this.mesh.faceNormal[f0].clone().add(this.mesh.faceNormal[f1]).normalize();
		return this.mesh.edgeMid[e].clone().addScaledVector(n, this.offset);
	}

	updateSkeleton() {
		this.skeleton.children.slice().forEach(c => { this.skeleton.remove(c); disposeObject(c); });
		this.skeleton.visible = this.showSkeleton && !this.paintMode;
		const { mesh, graph } = this;
		const r = mesh.meanEdgeLength * 0.04;
		const nodes = [], links = [];
		for (let f = 0; f < mesh.nbFaces; ++f) {
			const id = graph.facePatch[f];
			if (id === null) continue;
			const color = new THREE.Color(graph.getPatch(id).color).multiplyScalar(0.45);
			const isRoot = graph.faceParent[f] < 0;
			nodes.push({ p: this.nodePosition(f), r: isRoot ? r * 2.2 : r * 1.3, color });
			if (!isRoot) {
				const h = this.hingePosition(graph.faceHinge[f]);
				links.push({ a: this.nodePosition(graph.faceParent[f]), b: h, color });
				links.push({ a: h, b: this.nodePosition(f), color });
			}
		}
		if (nodes.length) this.skeleton.add(makeSpheres(nodes, this.skeletonMaterial));
		if (links.length) this.skeleton.add(makeSegments(links, r * 0.45, this.skeletonMaterial));
	}

	/// returns {face, edge, dart} under the ray, edge = -1 if not close to an edge
	pick(raycaster) {
		const hit = raycaster.intersectObject(this.faces)[0];
		if (!hit) return null;
		const f = this.triFace[hit.faceIndex];
		const point = this.content.worldToLocal(hit.point.clone()); // mesh coordinates
		const mesh = this.mesh;
		const line = new THREE.Line3(), closest = new THREE.Vector3();
		let best = null;
		for (const d of mesh.faceDarts(f)) {
			line.set(mesh.vertexPos(d), mesh.vertexPos(mesh.phi1(d)));
			line.closestPointToPoint(point, true, closest);
			const dist = closest.distanceTo(point);
			line.closestPointToPoint(mesh.faceCenter[f], true, closest);
			const ref = closest.distanceTo(mesh.faceCenter[f]);
			if (dist < ref * 0.3 && (!best || dist < best.dist))
				best = { dist, d };
		}
		return { face: f, edge: best ? mesh.edgeOf(best.d) : -1, dart: best?.d, point };
	}

	/// danger: highlight in red (the click would delete)
	setHover(pick, danger = false) {
		const color = danger ? DELETE_COLOR : HOVER_COLOR;
		this.hover.children.slice().forEach(c => { this.hover.remove(c); disposeObject(c); });
		if (!pick) return;
		const mesh = this.mesh;
		if (pick.edge >= 0) {
			const d = mesh.edgeDart[pick.edge];
			const seg = { a: mesh.vertexPos(d), b: mesh.vertexPos(mesh.phi1(d)), color: new THREE.Color(color) };
			this.hover.add(makeSegments([seg], mesh.meanEdgeLength * 0.02, new THREE.MeshBasicMaterial()));
		} else {
			const pts = mesh.faceDarts(pick.face).map(d => mesh.vertexPos(d).clone().addScaledVector(mesh.faceNormal[pick.face], this.offset * 0.5));
			const geometry = new THREE.BufferGeometry().setFromPoints(pts);
			this.hover.add(new THREE.LineLoop(geometry, new THREE.LineBasicMaterial({ color })));
		}
	}
}
