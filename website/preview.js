// The 3D preview: the outline revolved, turned by dragging.
import * as THREE from "./vendor/three@0.170.0/three.module.min.js";
import { SETTINGS } from "./geometry.js";
import { S } from "./strings.js";

const $ = (id) => document.getElementById(id);

// ---------- 3D preview: matte black, one hard side light, shadow on the paper ----------
let renderer = null; // stays null where WebGL is unavailable: the stage then explains, the rest of the page works
try {
  renderer = new THREE.WebGLRenderer({ canvas: $("three"), antialias: true, alpha: true });
  renderer.shadowMap.enabled = true;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
} catch (err) {
  console.warn(err);
  $("stage").replaceChildren(Object.assign(document.createElement("p"), { textContent: S.noWebgl }));
}
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(28, 1, 10, 3000);
const sun = new THREE.DirectionalLight(0xffffff, 3.4);
sun.position.set(-260, 210, 120);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -260, right: 260, top: 260, bottom: -260, near: 10, far: 1200 });
scene.add(sun, new THREE.HemisphereLight(0xfff4e0, 0x6f675a, 0.45));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), new THREE.ShadowMaterial({ color: 0x17150f, opacity: 0.3 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const material = new THREE.MeshStandardMaterial({ color: 0x151410, roughness: 0.85, metalness: 0 });
const COLOURS = { // id (strings.js S.colours) -> material look
  black: { color: 0x151410, roughness: 0.85, metalness: 0 },
  white: { color: 0xe9e6de, roughness: 0.85, metalness: 0 },
  marble: { color: 0xffffff, roughness: 0.3, metalness: 0 },
  red: { color: 0xd7261e, roughness: 0.8, metalness: 0 },
};
let marbleMap = null;
function marbleTexture() { // white stone with a few wandering grey veins, drawn once
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const g = c.getContext("2d");
  g.fillStyle = "#ecebe7";
  g.fillRect(0, 0, 512, 512);
  g.lineCap = "round";
  for (let v = 0; v < 26; v++) {
    const thick = v < 6;
    let x = Math.random() * 512, y = Math.random() * 512, a = Math.random() * 6.3;
    g.strokeStyle = thick ? "rgba(90,92,98,.55)" : "rgba(110,112,118,.3)";
    g.lineWidth = thick ? 2.5 : 1;
    g.beginPath(); g.moveTo(x, y);
    for (let i = 0; i < 40; i++) {
      a += (Math.random() - 0.5) * 1.1;
      x += Math.cos(a) * 14; y += Math.sin(a) * 14;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function setColour(id) { // swaps the look only; the geometry is untouched
  const { color, roughness, metalness } = COLOURS[id];
  material.color.set(color);
  Object.assign(material, { roughness, metalness });
  material.map = id === "marble" ? (marbleMap ??= marbleTexture()) : null;
  material.needsUpdate = true;
}
let sculpture = null;

export function build3D(outline) { // the same outline that becomes the STL
  if (!renderer) return;
  if (sculpture) { scene.remove(sculpture); sculpture.geometry.dispose(); }
  sculpture = new THREE.Mesh(new THREE.LatheGeometry(outline.map(([r, z]) => new THREE.Vector2(r, z)), SETTINGS.SECTIONS), material);
  sculpture.castShadow = true;
  scene.add(sculpture);
}

// The solid is round, so "turning" it means orbiting the camera while the light stays put.
// Horizontal drag turns, vertical drag tilts (from just below eye level to almost overhead).
let azimuth = 0.6, tilt = 0.05, drag = null, last = performance.now();
const stage = $("stage");
new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = stage;
  if (!w || !renderer) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}).observe(stage);
stage.addEventListener("pointerdown", (e) => { drag = [e.clientX, e.clientY]; stage.setPointerCapture(e.pointerId); });
stage.addEventListener("pointermove", (e) => {
  if (!drag) return;
  azimuth -= (e.clientX - drag[0]) * 0.01;
  tilt = Math.min(1.4, Math.max(-0.1, tilt + (e.clientY - drag[1]) * 0.01));
  drag = [e.clientX, e.clientY];
});
for (const t of ["pointerup", "pointercancel"]) stage.addEventListener(t, () => { drag = null; });

renderer?.setAnimationLoop((now) => {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (stage.hidden || !sculpture) return;
  if (!drag) azimuth += dt * 0.35;
  const at = SETTINGS.HEIGHT_MM * (1 + SETTINGS.BASE_H) * 0.47, d = 560, flat = d * Math.cos(tilt);
  camera.position.set(flat * Math.sin(azimuth), at + d * Math.sin(tilt), flat * Math.cos(azimuth));
  camera.lookAt(0, at, 0);
  renderer.render(scene, camera);
});
