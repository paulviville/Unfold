import * as THREE from '../CMapJS/Libs/three.module.js';

/**
 * Per-patch label settings for the 2D view and the exports.
 * Sizes are in mm, null meaning "use the global size". The patch number is
 * placed at the root face (center) or outside a corner of the patch, then
 * shifted by (dx, dy) mm (y pointing up).
 * Edge numbers sit centered on their edge, the edge being the text baseline,
 * then shifted by edgeAlong mm along the edge and edgeAway mm into the face.
 */
export const LABEL_ANCHORS = ['center', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
export const EDGE_GAP = 0.5; // mm, default gap between an edge and its number
/// printed colour of a patch (see the 3D colouring view), white by default
export const WHITE = '#ffffff';
export const isPainted = patch => !!patch.paint && patch.paint.toLowerCase() !== WHITE;

export function defaultLabels() {
	return { edgeSize: null, patchSize: null, anchor: 'center', dx: 0, dy: 0, edgeAlong: 0, edgeAway: EDGE_GAP };
}

/**
 * Skeleton graph drawn on the mesh.
 *
 * Each patch is a tree whose nodes are mesh faces. The root face is the face
 * that created the patch; every other face is attached to a parent face
 * through a shared mesh edge (the "hinge", which becomes a fold line once the
 * patch is unfolded).
 */
export class PatchGraph {
	constructor(mesh) {
		this.mesh = mesh;
		this.patches = [];      // {id, color: '#rrggbb', paint: '#rrggbb', root: faceIndex, transform: {x, y, angle} | null}
		this.nextId = 1;
		this.facePatch = new Array(mesh.nbFaces).fill(null); // patch id per face
		this.faceParent = new Array(mesh.nbFaces).fill(-1);  // parent face index
		this.faceHinge = new Array(mesh.nbFaces).fill(-1);   // edge index to parent
		this.flapFlip = new Set();              // edges whose flap goes on the other side
		// groups of patches, named A, B, C… by their order unless renamed; every patch is in one group
		this.groups = [];       // {id, name (null: its letter), hidden, exploded, highlighted, unlabelled}
		this.nextGroupId = 1;
		this.activeGroup = this.createGroup(true).id; // group of new patches
		this.listeners = [];
	}

	onChange(func) { this.listeners.push(func); }
	notify() { this.listeners?.forEach(func => func()); }

	getPatch(id) { return this.patches.find(p => p.id === id); }
	/// position of the patch in its group, from 1
	patchNumber(id) {
		const patch = this.getPatch(id);
		return patch ? this.groupPatches(patch.group).indexOf(patch) + 1 : 0;
	}
	/// "A1", "B3", "Wing 2"…: group and number of the patch in its group
	patchLabel(id) {
		const patch = this.getPatch(id);
		if (!patch) return '?';
		return this.groupLabel(patch.group) + (this.getGroup(patch.group)?.name ? ' ' : '') + this.patchNumber(id);
	}

	// ----- groups -----

	getGroup(id) { return this.groups.find(g => g.id === id); }
	/// A … Z, then AA, AB…
	static letters(index) {
		let s = '';
		for (let i = index + 1; i > 0; i = Math.floor((i - 1) / 26))
			s = String.fromCharCode(65 + (i - 1) % 26) + s;
		return s;
	}
	groupLabel(id) {
		const i = this.groups.findIndex(g => g.id === id);
		if (i < 0) return '?';
		if (this.groups[i].name) return this.groups[i].name;
		// another group may have been given this letter as its name
		let letter = i;
		while (this.groups.some(g => g.name === PatchGraph.letters(letter))) letter += this.groups.length;
		return PatchGraph.letters(letter);
	}
	/// an empty name gives the letter back; false when another group has this name
	renameGroup(id, name) {
		const group = this.getGroup(id);
		name = name.trim().replace(/\s+/g, ' ');
		if (!group || name === this.groupLabel(id)) return true;
		if (name && this.groups.some(g => g !== group && this.groupLabel(g.id) === name)) return false;
		group.name = name || null;
		this.notify();
		return true;
	}
	groupPatches(id) { return this.patches.filter(p => p.group === id); }

	createGroup(silent = false, id = this.nextGroupId) {
		const group = { id, name: null, hidden: false, exploded: false, highlighted: false, unlabelled: false };
		this.nextGroupId = Math.max(this.nextGroupId, id + 1);
		this.groups.push(group);
		if (!silent) this.notify();
		return group;
	}

	/// removes a group; its patches go to the first remaining group (the last group can't be removed)
	removeGroup(id) {
		const i = this.groups.findIndex(g => g.id === id);
		if (i < 0 || this.groups.length < 2) return false;
		this.groups.splice(i, 1);
		const target = this.groups[Math.max(0, i - 1)].id;
		this.patches.forEach(p => { if (p.group === id) p.group = target; });
		if (this.activeGroup === id) this.activeGroup = target;
		this.notify();
		return true;
	}

	setPatchGroup(patchId, groupId) {
		const patch = this.getPatch(patchId);
		if (!patch || !this.getGroup(groupId) || patch.group === groupId) return false;
		// moves to the end of the target group
		this.patches.splice(this.patches.indexOf(patch), 1);
		this.patches.push(patch);
		patch.group = groupId;
		this.notify();
		return true;
	}

	static randomColor() {
		const c = new THREE.Color().setHSL(Math.random(), 0.55 + Math.random() * 0.3, 0.55 + Math.random() * 0.15);
		return '#' + c.getHexString();
	}

	children(f) {
		// children are neighbours of f across one of its edges
		const result = [];
		for (const d of this.mesh.faceDarts(f)) {
			const g = this.mesh.faceOf(this.mesh.phi2(d));
			if (g >= 0 && this.faceParent[g] === f && this.faceHinge[g] === this.mesh.edgeOf(d) && this.facePatch[g] !== null)
				result.push(g);
		}
		return result;
	}

	/// faces of a patch in breadth-first order (parents before children)
	patchFaces(id) {
		const patch = this.getPatch(id);
		if (!patch) return [];
		const order = [patch.root];
		for (let i = 0; i < order.length; ++i)
			order.push(...this.children(order[i]));
		return order;
	}

	isTreeEdge(e) {
		const [f0, f1] = this.mesh.edgeFaces(e);
		return (f0 >= 0 && this.faceHinge[f0] === e && this.faceParent[f0] === f1) ||
			(f1 >= 0 && this.faceHinge[f1] === e && this.faceParent[f1] === f0);
	}

	createPatch(face, color = PatchGraph.randomColor(), id = this.nextId, group = this.activeGroup) {
		if (this.facePatch[face] !== null) return null;
		if (!this.getGroup(group)) group = this.groups[0].id;
		const patch = { id, color, paint: WHITE, root: face, group, transform: null, labels: defaultLabels(), edgeLabels: {}, hidden: false, exploded: false, highlighted: false, unlabelled: false };
		this.nextId = Math.max(this.nextId, id + 1);
		this.patches.push(patch);
		this.facePatch[face] = id;
		this.faceParent[face] = -1;
		this.faceHinge[face] = -1;
		this.notify();
		return patch;
	}

	/// attaches face `child` to face `parent` through edge e
	addNode(parent, child, e, silent = false) {
		if (this.facePatch[parent] === null || this.facePatch[child] !== null || child < 0)
			return false;
		const [f0, f1] = this.mesh.edgeFaces(e);
		if (!((f0 === parent && f1 === child) || (f1 === parent && f0 === child)))
			return false;
		this.facePatch[child] = this.facePatch[parent];
		this.faceParent[child] = parent;
		this.faceHinge[child] = e;
		if (!silent) this.notify();
		return true;
	}

	/// removes face f and all of its descendants; removes the patch if f is its root
	removeNode(f) {
		const id = this.facePatch[f];
		if (id === null) return;
		const stack = [f];
		while (stack.length) {
			const g = stack.pop();
			stack.push(...this.children(g));
			this.facePatch[g] = null;
			this.faceParent[g] = -1;
			this.faceHinge[g] = -1;
		}
		const patch = this.getPatch(id);
		if (patch.root === f)
			this.patches.splice(this.patches.indexOf(patch), 1);
		this.notify();
	}

	removePatch(id) {
		const patch = this.getPatch(id);
		if (patch) this.removeNode(patch.root);
	}

	clear() {
		this.patches = []; // ids are not used again: the booklet refers to them
		this.facePatch.fill(null);
		this.faceParent.fill(-1);
		this.faceHinge.fill(-1);
		this.flapFlip.clear();
		this.notify();
	}
}
