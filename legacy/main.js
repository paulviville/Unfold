import * as THREE from './CMapJS/Libs/three.module.js';

import {CMap1, CMap2, Graph} from './CMapJS/CMap/CMap.js';
import { loadCMap2 } from './CMapJS/IO/SurfaceFormats/CMap2IO.js';
import Renderer from './CMapJS/Rendering/Renderer.js';
import { OrbitControls } from './CMapJS/Libs/OrbitsControls.js';

import * as meshes from './meshes.js';
import Skeleton, { Key, SkeletonRenderer } from './Skeleton.js';
import { DualQuaternion } from './DualQuaternion.js';
import { computeFace_normals } from './CMapJS/Modeling/Geometry/normal.js';

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xDDDDDD);
const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.001, 1000.0);
camera.position.set(0, 0, 2);

const renderer = new THREE.WebGLRenderer();
renderer.setSize( window.innerWidth, window.innerHeight );
document.body.appendChild( renderer.domElement );

const orbit_controls = new OrbitControls(camera, renderer.domElement)


window.addEventListener('resize', function() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
});

let ambientLight = new THREE.AmbientLight(0xAAAAFF, 0.5);
scene.add(ambientLight);
let pointLight0 = new THREE.PointLight(0x3137DD, 5);
pointLight0.position.set(10,8,5);
scene.add(pointLight0);

console.log(meshes)
let mesh = loadCMap2("off", meshes.dodecahedron_off)
let meshRenderer = new Renderer(mesh)
mesh.setEmbeddings(mesh.edge)
mesh.setEmbeddings(mesh.face)
const meshPos = mesh.getAttribute(mesh.vertex, "position");
// meshRenderer.vertices.create();
meshRenderer.edges.create({size: 2.9});
meshRenderer.faces.create({color: new THREE.Color(0x00DDFF), side: THREE.DoubleSide});
// meshRenderer.vertices.addTo(scene);
meshRenderer.edges.addTo(scene);
meshRenderer.faces.addTo(scene);


const uMesh = new CMap1();
uMesh.setEmbeddings(uMesh.vertex);
uMesh.setEmbeddings(uMesh.face);
const uMeshPos = uMesh.addAttribute(uMesh.vertex, "position");
const uMeshPos0 = uMesh.addAttribute(uMesh.vertex, "position0");
const uMeshFaceBone = uMesh.addAttribute(uMesh.face, "faceBone");

const uMeshRenderer = new Renderer(uMesh);

// let patchID = mesh.addAttribute(mesh.face, "patchID");
// console.log(patchID)
// let patchColor = new THREE.Color(0x00AA11);
// let patchColorE = new THREE.Color(0x007700);
// let patchGraph = new Graph;
// patchGraph.setEmbeddings(patchGraph.vertex)
// let pgPosition = patchGraph.addAttribute(patchGraph.vertex, "position");
// let initiatedPatch = false;
// let patchNb = 0;

// let graphRenderer = new Renderer(patchGraph);
// graphRenderer.vertices.create({size: 0.050});
// graphRenderer.vertices.addTo(scene)

const raycaster = new THREE.Raycaster;
const mouse = new THREE.Vector2;

function setMouse(event) {
	mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
	mouse.y = - (event.clientY / window.innerHeight) * 2 + 1;
}


const meshFaceCenters = mesh.addAttribute(mesh.face, "faceCenters");
const meshEdgeMids = mesh.addAttribute(mesh.edge, "edgeMid");
const meshFaceBones = mesh.addAttribute(mesh.face, "faceBones");
const meshFaceNormals = mesh.addAttribute(mesh.face, "faceNormals");
const markedFace = mesh.newMarker(mesh.face);

function preprocessMesh() {
	mesh.foreach(mesh.face, fd => {
		const fId = mesh.cell(mesh.face, fd);
		meshFaceCenters[fId] = new THREE.Vector3;
		mesh.foreachIncident(mesh.vertex, mesh.face, fd, vd => {
			meshFaceCenters[fId].add(meshPos[mesh.cell(mesh.vertex, vd)]);
		});
		meshFaceCenters[fId].divideScalar(mesh.codegree(mesh.face, fd));
	});

	mesh.foreach(mesh.edge, ed => {
		const eId = mesh.cell(mesh.edge, ed);
		meshEdgeMids[eId] = meshPos[mesh.cell(mesh.vertex, ed)].clone();
		meshEdgeMids[eId].add(meshPos[mesh.cell(mesh.vertex, mesh.phi2[ed])]);
		meshEdgeMids[eId].multiplyScalar(0.5);
 	});

	computeFace_normals(mesh, meshPos, meshFaceNormals);
}

preprocessMesh();
console.log(meshFaceCenters);
console.log(meshEdgeMids);

// const keyHeld = {};

const skeleton = new Skeleton;
const skelRenderer = new SkeletonRenderer(skeleton);

function updateSkeletonRender() {
	skelRenderer.computePositions(0);
	if(skelRenderer.vertices) {
		scene.remove(skelRenderer.vertices);
	}	
	skelRenderer.createVertices();
	scene.add(skelRenderer.vertices);

	if(skelRenderer.edges) {
		scene.remove(skelRenderer.edges);
	}	
	skelRenderer.createEdges();
	scene.add(skelRenderer.edges);


}
	// const SkeletonRenderer = new SkeletonRenderer(skeleton)
let patchId = 0;
function createRoot(fd) {
	if(markedFace.marked(fd)){
		console.log("SKIP : marked face")
		return;
	}
	else 
		console.log("unmarked face")

	markedFace.mark(fd);

	const fId = mesh.cell(mesh.face, fd)
	const root = skeleton.newBone("patch" + patchId);
	const center = meshFaceCenters[fId];
	const translation = new THREE.Quaternion(center.x, center.y, center.z, 0);
	const rotation = new THREE.Quaternion;
	const transform = DualQuaternion.setFromRotationTranslation(rotation, translation);
	transform.normalize();

	const key = new Key(0, transform);
	skeleton.addKey(root, key);
	meshFaceBones[fId] = root;
	console.log(markedFace)
	updateSkeletonRender();	
}

function addBranch(ed) {
	if(markedFace.marked(ed) && markedFace.marked(mesh.phi2[ed])) {
		console.log("SKIP : both faces marked");
		return;
	}

	const d0 = markedFace.marked(ed) ? ed : mesh.phi2[ed];
	const d1 = mesh.phi2[d0];
	markedFace.mark(d1)
	const eId = mesh.cell(mesh.edge, ed);
	const fId = mesh.cell(mesh.face, d0);

	const parent = meshFaceBones[fId];
	const bone0 = skeleton.newBone();
	const bone1 = skeleton.newBone();
	skeleton.setParent(bone0, parent);
	skeleton.setParent(bone1, bone0);

	meshFaceBones[mesh.cell(mesh.face, d1)] = bone1;


	const mid = meshEdgeMids[eId];

	const center0 = meshFaceCenters[fId];
	const v0 = mid.clone().sub(center0);
	const translation0 = new THREE.Quaternion(v0.x, v0.y, v0.z, 0);

	const center1 = meshFaceCenters[mesh.cell(mesh.face, d1)];
	const v1 = center1.clone().sub(mid);
	const translation1 = new THREE.Quaternion(v1.x, v1.y, v1.z, 0);
	
	const rotation0 = new THREE.Quaternion;
	const rotation1 = new THREE.Quaternion;
	const transform0 = DualQuaternion.setFromRotationTranslation(rotation0, translation0);
	const transform1 = DualQuaternion.setFromRotationTranslation(rotation1, translation1);
	transform0.normalize();
	transform1.normalize();

	v0.normalize();
	v1.normalize();

	const targetRotation1 = new THREE.Quaternion;
	targetRotation1.setFromUnitVectors(v0, v1);

	const targetTransform1 = DualQuaternion.setFromRotationTranslation(targetRotation1, translation1);

	const key0 = new Key(0, transform0);
	const key1 = new Key(0, transform1);
	const key1Target = new Key(1, targetTransform1);
	skeleton.addKey(bone0, key0);
	skeleton.addKey(bone1, key1);
	skeleton.addKey(bone1, key1Target);

	console.log(parent, bone0, bone1);
	console.log(transform0, transform1)


	updateSkeletonRender();
}

window.testSkeleton = function(t) {
	skeleton.computeWorldTransforms(0);
	skeleton.setBindTransforms()

	mesh.foreach(mesh.face, fd => {
		let fId = mesh.cell(mesh.face, fd);
		let bone = meshFaceBones[fId];
		if(bone != undefined) {
			let ufd = uMesh.addFace(mesh.codegree(mesh.face, fd));
			mesh.foreachDartPhi1(fd, d => {
				uMeshPos0[uMesh.cell(uMesh.vertex, ufd)] = meshPos[mesh.cell(mesh.vertex, d)].clone();
				uMeshPos[uMesh.cell(uMesh.vertex, ufd)] = new THREE.Vector3;
				ufd = uMesh.phi1[ufd];
			});
			uMeshFaceBone[uMesh.cell(uMesh.face, ufd)] = bone
		}
		// else {

		// }
	})

	skelRenderer.computePositions(t);
	skeleton.computeOffsets()
	skelRenderer.updateVertices();
	skelRenderer.updateEdges();


	uMesh.foreach(uMesh.vertex, vd => {
		const vId = uMesh.cell(uMesh.vertex, vd);
		const faceBone = uMeshFaceBone[mesh.cell(uMesh.face, vd)];
		const transform = skeleton.getOffset(faceBone);
		const pb = uMeshPos0[vId].clone();
		console.log(vId, faceBone, transform, pb)

		const pdq = DualQuaternion.setFromTranslation(pb);
		pdq.multiplyDualQuaternions(transform, pdq);
		uMeshPos[vId].copy(pdq.transform(new THREE.Vector3));
		// let pb = skinBind[v].clone();
		// let dqBlend = new DualQuaternion(new THREE.Quaternion(0,0,0,0), new THREE.Quaternion(0,0,0,0));
		// for(let w = 0; w < skinWeights[v].length; ++w) {
		// 	let b = skinWeights[v][w];
		// 	let off = skeleton.getOffset(b.b);
		// 	dqBlend.addScaledDualQuaternion(off, b.w);
		// }
		// dqBlend.normalize();
		// let pdq = DualQuaternion.setFromTranslation(pb);
		// pdq.multiplyDualQuaternions(dqBlend, pdq)

		// skinPos[v].copy(pdq.transform(new THREE.Vector3));

	});

	uMeshRenderer.vertices.create();
	uMeshRenderer.vertices.addTo(scene);
	uMeshRenderer.edges.create();
	uMeshRenderer.edges.addTo(scene);
}

const selectMouseDown = function(event) {
	setMouse(event);
	if(event.button == 2){
		console.log(event.button)
		raycaster.setFromCamera(mouse, camera);
		let face = raycaster.intersectObject(meshRenderer.faces.mesh)[0];
		let edge = raycaster.intersectObject(meshRenderer.edges.mesh)[0];

		console.log(edge, face)
		if(face) {
			if(edge && face.distance > edge.distance) {
				let ed = meshRenderer.edges.mesh.ed[edge.instanceId];
				addBranch(ed)
			}
			else {
				let fd = meshRenderer.faces.mesh.fd[face.faceIndex];
				createRoot(fd);
			}
		}
		else {
			if(edge) {
				console.log("creating edge")
				let ed = meshRenderer.edges.mesh.ed[edge.instanceId];
				addBranch(ed)
			}
		}
	}
}




renderer.domElement.addEventListener( 'pointerdown', selectMouseDown );


function update ()
{
}

function render()
{
	renderer.render(scene, camera);
}

function mainloop()
{
    update();
    render();
    requestAnimationFrame(mainloop);
}

mainloop();