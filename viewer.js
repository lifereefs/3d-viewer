// LifeReefs 3D viewer v6 (session 013). ES module; local three.js 0.160.0 only; no network beyond this folder.
// Stages come from each glb's node extras `lr_stage` (0 context, always on; 1-9 stages). The P04 glbs carry no
// animation, so the construction sequence is played by the viewer itself; a clip named "Construction" is preferred
// if a later glb carries one (USE_CLIP).
import * as THREE from './lib/three.module.min.js';
import { OrbitControls } from './lib/OrbitControls.js';
import { GLTFLoader } from './lib/GLTFLoader.js';
import { MeshoptDecoder } from './lib/meshopt_decoder.module.js';
import { clockU, makeSky, waterMaterial, buildDressing, batchModel, readWalk } from './scene6.js';

const USE_CLIP = true;            // prefer a "Construction" clip when the glb has one (v1 path)
const CLIP_NAME = 'Construction';
const CAM_MOVE = true;            // closer camera move during stages 6-9 (models whose config has camera.close)
const RISE = 1.5;                 // metres an object rises from as it appears
const SCALE0 = 0.001;             // starting scale of an appearing object
const APPEAR = 1.2;               // seconds one object takes to appear (capped at 60 % of its stage window)
const EDGE_LINES = true;          // thin edge lines on stage 4-6 meshes
const EDGE_STAGES = [4, 5, 6];
const EDGE_MAX_TRIS = 20000;
const EDGE_ANGLE = 35;
const ENV_MAP = true;             // in-code gradient environment so reflective frames read correctly, not black
const ENV_INTENSITY = 1.0;
const EXPOSURE = 1.0;
const HEMI = 0.9;                 // hemisphere fill (was 1.15 before the environment)
const CONFIG_URL = './models/config.json';
const HIDE_LAYER = 31;            // meshes moved here are not drawn (children unaffected)

const $ = (id) => document.getElementById(id);
const ui = {
  canvas: $('view'), loading: $('loading'), loadbar: $('loadbar'), error: $('error'),
  play: $('play'), scrub: $('scrub'), stages: $('stages'), reset: $('reset'),
  seg: Array.from(document.querySelectorAll('.seg')),
};

const small = () => Math.min(window.innerWidth, window.innerHeight) <= 480 || window.matchMedia('(max-width: 480px)').matches;
// one-row controls with a sheet: phones and narrow frames
const compactQ = window.matchMedia('(max-width: 640px), (max-height: 480px)');
const phone = window.matchMedia('(pointer: coarse)').matches && small();
// lighter model files on phones and low-memory devices (config phoneFile per model)
const lowMem = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 2;
const usePhoneFile = phone || lowMem;
const fileFor = (def) => (usePhoneFile && def.phoneFile) ? def.phoneFile : def.file;

function fail(msg) {
  ui.loading.classList.add('done');
  ui.error.textContent = msg;
  ui.error.hidden = false;
}

// ---------- renderer ----------
let renderer;
try {
  const probe = document.createElement('canvas');
  if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) throw new Error('no webgl');
  renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  fail('3D graphics are not available in this browser, so the model cannot be shown.');
  throw e;
}
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = EXPOSURE;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const SKY = new THREE.Color(0xe7eef4);
const scene = new THREE.Scene();
scene.background = null;
const skyDome = makeSky(); scene.add(skyDome);
scene.fog = new THREE.Fog(SKY, 400, 1200);

const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 3000);
const hemi = new THREE.HemisphereLight(0xf3f1ec, 0xb5a48c, HEMI);
scene.add(hemi);

// environment for reflective parts: a small gradient sky built in code (sky-blue top, warm light-grey horizon, sand ground)
// plus a soft sun patch, prefiltered with PMREM. No file, no request. The background stays the flat sky colour.
function buildEnvironment() {
  const env = new THREE.Scene();
  const geo = new THREE.SphereGeometry(50, 48, 24);
  const top = new THREE.Color(0x8fb8dc), hor = new THREE.Color(0xe9e2d6), gnd = new THREE.Color(0xc8ab82);
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 50;
    if (y >= 0) c.copy(hor).lerp(top, Math.pow(y, 0.6)); else c.copy(hor).lerp(gnd, Math.min(1, -y * 4));
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  env.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const sunPatch = new THREE.Mesh(new THREE.CircleGeometry(6, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.96, 0.88).multiplyScalar(6) }));
  sunPatch.position.set(0.55, 1.0, 0.35).normalize().multiplyScalar(45);
  sunPatch.lookAt(0, 0, 0);
  env.add(sunPatch);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(env, 0.02);
  pmrem.dispose(); geo.dispose();
  return rt.texture;
}
if (ENV_MAP) { scene.environment = buildEnvironment(); scene.environmentIntensity = ENV_INTENSITY; }
const sun = new THREE.DirectionalLight(0xffeacc, 3.2);
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
sun.shadow.radius = 4;
scene.add(sun, sun.target);

const controls = new OrbitControls(camera, ui.canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.zoomToCursor = true;
controls.zoomSpeed = 0.9;
controls.rotateSpeed = 0.75;
controls.screenSpacePanning = false;     // pan stays on the ground plane
controls.maxPolarAngle = THREE.MathUtils.degToRad(84);
controls.minPolarAngle = THREE.MathUtils.degToRad(5);
controls.listenToKeyEvents(ui.canvas);
controls.keyPanSpeed = 14;
let userMoved = false;                    // the visitor took the camera: no automatic camera move until Reset view
controls.addEventListener('start', () => { userMoved = true; });

let lowRes = false, noShadow = false;
function applyQuality() {
  const s = small();
  const cap = lowRes ? 1 : phone ? 1.5 : 2;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
  const shadows = !s && !noShadow;
  if (renderer.shadowMap.enabled !== shadows) {
    renderer.shadowMap.enabled = shadows;
    sun.castShadow = shadows;
    scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => { m.needsUpdate = true; }); });
  }
}

function resize() {
  const w = ui.canvas.clientWidth || 1, h = ui.canvas.clientHeight || 1;
  applyQuality();
  renderer.setSize(w, h, false);
  camera.aspect = w / h; if (camera.view && camera.view.enabled) { camera.clearViewOffset(); slide = 0; }
  camera.updateProjectionMatrix();
  if (cur && home && !walking && !pullOn && stop < 0 && !flight && !userMoved && Math.abs(Math.log(camera.aspect / home.aspect)) > 0.08) frame(cur);
  else if (cur) fitLimits(cur);
}
new ResizeObserver(resize).observe(ui.canvas);
window.addEventListener('resize', resize);

// ---------- state ----------
let config = null;
let cur = null;                 // current model record
const cache = new Map();        // id -> model record
const layerOn = new Array(10).fill(true);
let playing = false, finished = false, t = 0, speed = 1;
let stageButtons = [];

// ---------- stage buttons ----------
function buildStageButtons(labels) {
  ui.stages.textContent = '';
  stageButtons = labels.map((label, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn stage-btn';
    b.textContent = label;
    b.dataset.stage = String(i + 1);
    b.setAttribute('aria-pressed', 'true');
    b.setAttribute('aria-label', label + ' layer');
    b.addEventListener('click', () => {
      const s = i + 1;
      layerOn[s] = !layerOn[s];
      b.setAttribute('aria-pressed', String(layerOn[s]));
      applyVisibility();
    });
    ui.stages.appendChild(b);
    return b;
  });
}

// ---------- model preparation ----------
const stageOf = (o) => {
  const v = o.userData ? o.userData.lr_stage : undefined;
  const n = typeof v === 'string' ? parseInt(v, 10) : v;
  return Number.isInteger(n) && n >= 0 && n <= 9 ? n : null;
};

function prepare(gltf, def) {
  const root = gltf.scene;
  const clip = USE_CLIP ? gltf.animations.find((a) => a.name === CLIP_NAME) : null;
  const animated = new Set(clip ? clip.tracks.map((tr) => tr.name.slice(0, tr.name.lastIndexOf('.'))) : []);
  const meshes = [];
  const edgeCache = new Map();

  root.traverse((o) => {
    if (!o.isMesh) return;
    // nearest ancestor-or-self carrying lr_stage gives the stage (a multi-material node exports as a group)
    let stage = 0, tag = null, anim = false;
    for (let p = o; p && p !== root.parent; p = p.parent) {
      if (!tag) { const s = stageOf(p); if (s !== null) { stage = s; tag = p; } }
      if (animated.has(p.name)) anim = true;
    }
    const own = [o.name, o.parent && o.parent.name]; const off = !!def.scene && def.scene.hide.some((n) => own.includes(n)) || (!!def.scene && /^MAT_(13|14|15)_/.test(o.material.name || ''));
    if (/^water/.test(o.name) || (tag && /^water/.test(tag.name))) o.material = water;
    o.castShadow = true;
    o.receiveShadow = true;
    const rec = { mesh: o, stage, tag, anim, line: null, unit: null, off };
    if (EDGE_LINES && EDGE_STAGES.includes(stage)) {
      const g = o.geometry;
      const tris = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
      if (tris <= EDGE_MAX_TRIS) {
        let eg = edgeCache.get(g.uuid);
        if (!eg) { eg = new THREE.EdgesGeometry(g, EDGE_ANGLE); edgeCache.set(g.uuid, eg); }
        const line = new THREE.LineSegments(eg, EDGE_MATERIAL);
        line.raycast = () => {};
        o.add(line);
        rec.line = line;
      }
    }
    meshes.push(rec);
  });

  const mixer = new THREE.AnimationMixer(root);
  let action = null;
  if (clip) {
    action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
  }
  const duration = clip ? clip.duration : (def.duration || 26);

  // bounds from the finished state of stages 1-9 (stage 0 far ground ignored)
  if (action) { action.time = duration; mixer.update(0); }
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  for (const r of meshes) if (r.stage) box.expandByObject(r.mesh, true);
  if (box.isEmpty()) box.setFromObject(root);
  const focus = box.clone();
  // points of the main building (frame, skin, roofs), used to fit it to the picture
  const hero = [], hr = def.camera && def.camera.hero, hv = new THREE.Vector3();
  for (const r of meshes) {
    if (r.stage < (hr ? 4 : 1) || r.off) continue;
    const pp = r.mesh.geometry.attributes.position, st = Math.max(1, Math.floor(pp.count / 60));
    for (let i = 0; i < pp.count; i += st) {
      hv.fromBufferAttribute(pp, i).applyMatrix4(r.mesh.matrixWorld);
      if (!hr || (hv.x > hr[0] && hv.x < hr[1] && hv.z > hr[2] && hv.z < hr[3])) hero.push([hv.x, hv.y, hv.z, r.stage]);
    }
  }

  const windows = [];
  const wdef = clip ? (def.clipWindows || clipWindows(clip, root)) : def.windows;   // a clip brings its own timeline
  for (let s = 1; s <= 9; s++) windows[s] = (wdef && wdef[String(s)]) || [0, 0];

  // build units: the outermost staged nodes; each rises and scales in about its own centre
  const units = [];
  if (!clip) {
    const tags = new Set(meshes.filter((r) => r.stage && r.tag).map((r) => r.tag));
    const center = focus.getCenter(new THREE.Vector3());
    for (const node of tags) {
      let nested = false;
      for (let p = node.parent; p && p !== root.parent; p = p.parent) if (tags.has(p)) { nested = true; break; }
      if (nested) continue;
      const wb = new THREE.Box3().expandByObject(node, true);
      const c = wb.getCenter(new THREE.Vector3());
      const par = node.parent;
      const pivot = par.worldToLocal(c.clone());
      const dp = par.worldToLocal(c.clone().add(new THREE.Vector3(0, -RISE, 0))).sub(pivot);
      units.push({ node, stage: stageOf(node), pivot, dp, pos: node.position.clone(), scl: node.scale.clone(),
        dist: Math.hypot(c.x - center.x, c.z - center.z), start: 0, len: 1, p: -1 });
    }
    for (let s = 1; s <= 9; s++) {
      const us = units.filter((u) => u.stage === s);
      if (!us.length) continue;
      const [a, b] = windows[s];
      const span = Math.max(b - a, 0.05);
      const len = Math.min(APPEAR, span * 0.6);
      const dmax = Math.max(...us.map((u) => u.dist), 1e-6);
      for (const u of us) { u.len = len; u.start = a + (u.dist / dmax) * (span - len); }
    }
    const unitOf = new Map(units.map((u) => [u.node, u]));
    for (const r of meshes) {
      if (!r.stage) continue;
      for (let p = r.mesh; p && p !== root.parent; p = p.parent) if (unitOf.has(p)) { r.unit = unitOf.get(p); break; }
    }
  }
  return { id: def.id, def, root, mixer, action, duration, meshes, units, box, focus, hero, windows, clipNames: gltf.animations.map((a) => a.name) };
}

// stage windows read from the clip: per stage, first to last key of the tracks that drive that stage's nodes
function clipWindows(clip, root) {
  const w = {};
  for (const tr of clip.tracks) {
    if (!tr.times.length) continue;
    const node = root.getObjectByName(tr.name.slice(0, tr.name.lastIndexOf('.')));
    let st = null;
    for (let p = node; p && st === null; p = p.parent) st = stageOf(p);
    if (!st) continue;
    // the span where the value actually changes (baked tracks often hold still at both ends)
    const n = tr.times.length, vs = tr.getValueSize(), v = tr.values;
    const same = (i, j) => { for (let c = 0; c < vs; c++) if (Math.abs(v[i * vs + c] - v[j * vs + c]) > 1e-5) return false; return true; };
    let i0 = 0, i1 = n - 1;
    while (i0 < n - 1 && same(i0 + 1, 0)) i0++;
    while (i1 > 0 && same(i1 - 1, n - 1)) i1--;
    if (i0 >= i1) continue;                    // a still track says nothing about timing
    const a = tr.times[i0], b = tr.times[i1];
    const k = String(st);
    w[k] = w[k] ? [Math.min(w[k][0], a), Math.max(w[k][1], b)] : [a, b];
  }
  return w;
}

const EDGE_MATERIAL = new THREE.LineBasicMaterial({ color: 0x2b3540, transparent: true, opacity: 0.28, depthWrite: false });

const easeOut = (x) => 1 - Math.pow(1 - x, 3);
function applyBuild() {
  if (!cur || cur.action) return;
  for (const u of cur.units) {
    const p = THREE.MathUtils.clamp((t - u.start) / u.len, 0, 1);
    if (p === u.p) continue;
    u.p = p;
    const e = easeOut(p), s = SCALE0 + (1 - SCALE0) * e;
    u.node.position.copy(u.pivot).addScaledVector(u.pos.clone().sub(u.pivot), s).addScaledVector(u.dp, 1 - e);
    u.node.scale.copy(u.scl).multiplyScalar(s);
    if (p === 1) { u.node.position.copy(u.pos); u.node.scale.copy(u.scl); }
  }
}

function visibleMeshCount() {
  if (!cur) return 0;
  let n = 0;
  for (const r of cur.meshes) {
    if (!r.shown) continue;
    let v = true;
    for (let p = r.mesh; p; p = p.parent) if (!p.visible) { v = false; break; }
    if (v) n++;
  }
  return n;
}

function applyVisibility() {
  if (!cur) return;
  renderer.shadowMap.needsUpdate = true;
  const bat = still();
  for (const r of cur.meshes) {
    let show = !( !r.stage && special && special.noGround);
    if (r.stage) {
      show = layerOn[r.stage];
      if (show && !r.anim) {
        const open = cur.windows[r.stage][0];
        show = r.unit ? (t > r.unit.start + 1e-4 || t >= cur.duration) : t >= open - 1e-4;
      }
    }
    if (r.off) show = false;
    r.shown = show; const draw = show && !(bat && r.inBatch);
    if (draw) r.mesh.layers.set(0); else r.mesh.layers.set(HIDE_LAYER);
    if (r.line) { if (draw) r.line.layers.set(0); else r.line.layers.set(HIDE_LAYER); }
  }
  if (cur.batches) for (const b of cur.batches) b.visible = bat && (b.userData.stage ? layerOn[b.userData.stage] : !(special && special.noGround));
  showDress();
}

// ---------- camera framing ----------
let home = null;
// camera place from which the given points fill the free part of the picture; dir = from the target to the camera
function fitView(pts, dir, fill, inset) {
  const f = dir.clone().normalize(), r = new THREE.Vector3(0, 1, 0).cross(f).normalize(), u = f.clone().cross(r), tan = Math.tan(THREE.MathUtils.degToRad(20)), H = ui.canvas.clientHeight || 1;
  const P = pts.map((p) => [p[0] * r.x + p[1] * r.y + p[2] * r.z, p[0] * u.x + p[1] * u.y + p[2] * u.z, p[0] * f.x + p[1] * f.y + p[2] * f.z]);
  const mid = (i) => (Math.min(...P.map((q) => q[i])) + Math.max(...P.map((q) => q[i]))) / 2;
  const free = 1 - (inset[0] + inset[1]) / H, off = (inset[1] - inset[0]) / H;
  let x = mid(0), y = mid(1), d = 60; const z = mid(2);
  for (let k = 0; k < 24; k++) {
    let a = 9, b = -9, c = 9, e = -9;
    for (const q of P) { const w = Math.max(d - (q[2] - z), 1) * tan, sx = (q[0] - x) / w / camera.aspect, sy = (q[1] - y) / w; a = Math.min(a, sx); b = Math.max(b, sx); c = Math.min(c, sy); e = Math.max(e, sy); }
    x += (a + b) / 2 * d * tan * camera.aspect; y += ((c + e) / 2 - off) * d * tan;
    d *= Math.pow(Math.max((b - a) / 2 / fill[0], (e - c) / 2 / (fill[1] * free)), 0.8);
  }
  const target = new THREE.Vector3().addScaledVector(r, x).addScaledVector(u, y).addScaledVector(f, z);
  return { target, pos: target.clone().addScaledVector(f, d) };
}
const insets = () => (compactQ.matches ? [54, 84] : [66, 60]);        // px kept free for the bars, top and bottom
function frame(m) {
  const cam = m.def.camera || {};
  const size = m.focus.getSize(new THREE.Vector3());
  const center = m.focus.getCenter(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 1);
  const ground = m.box.min.y;
  const target = new THREE.Vector3(center.x, ground + (cam.targetY != null ? size.y * cam.targetY : Math.min(size.y * 0.25, radius * 0.1)), center.z);
  if (cam.shift && camera.aspect >= 1) { target.x += cam.shift[0]; target.z += cam.shift[1]; }
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const fit = radius / Math.sin(Math.min(fov, fov * camera.aspect) / 2);
  const dist = fit * (camera.aspect < 1 ? (cam.fitPortrait || 0.78) : (cam.fit || 0.62));
  const narrow = camera.aspect < 1, dir = new THREE.Vector3().fromArray((narrow && cam.dirPortrait) || cam.dir || [1, 0.9, 1.25]).normalize();
  home = { target, pos: target.clone().addScaledVector(dir, dist), radius, ground, close: null, aspect: camera.aspect };
  if (m.hero.length) { const v = fitView(m.hero, dir, narrow ? [0.95, 0.9] : compactQ.matches ? [0.8, 1] : (cam.fill || [0.7, 0.9]), insets()); home.pos = v.pos; target.copy(v.target); }
  if (cam.close) {
    const sph = new THREE.Spherical().setFromVector3(home.pos.clone().sub(target));
    const portrait = camera.aspect < 1;     // narrow screens: a gentler move so the form stays in frame
    const close = new THREE.Spherical(sph.radius * (portrait ? (cam.close.scalePortrait || 0.9) : (cam.close.scale || 0.7)),
      THREE.MathUtils.clamp(sph.phi * (1 - (cam.close.lift || 0)), controls.minPolarAngle, controls.maxPolarAngle),
      sph.theta + THREE.MathUtils.degToRad((cam.close.azimuth || 0) * (portrait ? 0.4 : 1)));
    home.sphA = sph; home.sphB = close;
    home.close = target.clone().add(new THREE.Vector3().setFromSpherical(close));
    home.closeTarget = target.clone();
    home.closeSpan = cam.close.span || [6, 9];        // [first stage, stage whose end completes the move]
    if (cam.close.aim) {                               // aim at the centre of the given stage's parts (lifted to mid-height)
      const bb = new THREE.Box3();
      for (const r of m.meshes) if (r.stage === cam.close.aim) bb.expandByObject(r.mesh, true);
      if (!bb.isEmpty()) {
        const cc = bb.getCenter(new THREE.Vector3());
        home.closeTarget.set(cc.x, THREE.MathUtils.clamp(cc.y, ground, ground + size.y * 0.5), cc.z);
      }
    }
  }
  fitLimits(m);
  resetView();

  // light + shadow frustum sized to the site
  sun.position.copy(center).add(new THREE.Vector3(0.55, 1.0, 0.35).multiplyScalar(radius * 2));
  sun.target.position.copy(center);
  const sc = sun.shadow.camera;
  const sr = radius * 1.15;
  sc.left = -sr; sc.right = sr; sc.top = sr; sc.bottom = -sr;
  sc.near = radius * 0.2; sc.far = radius * 4.5;
  sc.updateProjectionMatrix();
  camera.near = Math.max(radius / 2000, 0.02); camera.far = radius * 20;
  camera.updateProjectionMatrix();
}
let special = null;                       // a preset view is on (config views)
function fitLimits() {
  if (!home) return;
  if (special) { controls.minDistance = 0.2; controls.maxDistance = 1e5; controls.minPolarAngle = 0; controls.maxPolarAngle = special.flat ? Math.PI / 2 : Math.PI * 0.9; return; }
  controls.minPolarAngle = THREE.MathUtils.degToRad(5); controls.maxPolarAngle = THREE.MathUtils.degToRad(84);
  controls.minDistance = home.radius * 0.04;
  controls.maxDistance = Math.max(home.radius * 2.2, home.pos.distanceTo(home.target) * 1.15);
}
function placeCamera(pos, target) {
  // drop any orbit momentum, then place the camera
  controls.enableDamping = false;
  controls.target.copy(target); camera.position.copy(pos); controls.update();
  controls.target.copy(target); camera.position.copy(pos); controls.update();
  controls.enableDamping = true;
}
function resetView() {
  if (!home) return;
  flight = null; if (stop >= 0) tourStop(false); if (walking) stopWalk(false); if (pullOn || pullK) { pullTo = null; stopPull(false); }
  if (special) endView();
  userMoved = false;
  placeCamera(home.pos, home.target); hasSafe = false;
}
// preset views: 'flat' ones use a far camera with a 1 degree lens, so a straight rib is drawn as a straight line
function setLayers(list) {
  for (let s = 1; s <= 9; s++) { layerOn[s] = !list || list.includes(s); stageButtons[s - 1].setAttribute('aria-pressed', String(layerOn[s])); }
}
function endView() {
  special = null; setLayers(null); camera.fov = 40; camera.near = Math.max(home.radius / 2000, 0.02); camera.far = home.radius * 20; camera.updateProjectionMatrix();
  fitLimits(); applyVisibility(); markView(-1);
}
function goView(i) {
  const v = cur && cur.def.views && cur.def.views[i]; if (!v) return;
  pause(); finished = true; seek(cur.duration); setPlayLabel(); setLayers(v.stages); special = v; applyVisibility();
  userMoved = true;
  const at = new THREE.Vector3().fromArray(v.at); let pos;
  if (v.flat) {
    camera.fov = 1; const need = Math.max(v.span / Math.max(camera.aspect, 0.01), v.span * 0.62), d = need / 2 / Math.tan(THREE.MathUtils.degToRad(0.5));
    pos = at.clone().addScaledVector(new THREE.Vector3().fromArray(v.dir).normalize(), d); if (v.dir[1] === 1) pos.z += d * 1e-4;
    camera.near = d - 150; camera.far = d + 300; scene.fog.near = 1e6; scene.fog.far = 2e6;
  } else { camera.fov = v.fov * (camera.aspect < 1 ? 1.25 : 1); pos = new THREE.Vector3().fromArray(v.pos); camera.near = 0.05; camera.far = home.radius * 20; }
  camera.updateProjectionMatrix(); fitLimits(); placeCamera(pos, at); markView(i);
}
function markView(i) { document.querySelectorAll('#views .btn').forEach((b, k) => b.setAttribute('aria-pressed', String(k === i))); }
function buildViews(def) {
  const el = $('views'); if (!el) return; el.textContent = ''; el.hidden = !(def.views && def.views.length);
  (def.views || []).forEach((v, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = v.name; b.setAttribute('aria-pressed', 'false'); b.addEventListener('click', () => goView(i)); el.appendChild(b); });
}
const tmpSph = new THREE.Spherical(), tmpV = new THREE.Vector3();
function cameraMove(force) {
  // smooth closer move across stages 6-9 while the sequence plays and the visitor has not taken the camera
  // (also follows the scrub bar; a visitor's own orbit or zoom switches it off until Reset view)
  if (!CAM_MOVE || !cur || !home || !home.close || userMoved || !(playing || force)) return;
  const a = cur.windows[home.closeSpan[0]][0], b = cur.windows[home.closeSpan[1]][1];
  const k = b > a ? THREE.MathUtils.smoothstep(t, a, b) : (t >= a ? 1 : 0);
  const A = home.sphA, B = home.sphB;
  tmpSph.set(A.radius + (B.radius - A.radius) * k, A.phi + (B.phi - A.phi) * k, A.theta + (B.theta - A.theta) * k);
  controls.target.copy(home.target).lerp(home.closeTarget, k);
  camera.position.copy(controls.target).add(tmpV.setFromSpherical(tmpSph));
}
function clampView() {
  if (!cur || !home || (special && special.flat)) return;
  if (special) { const f = Math.max(home.ground + 0.8, 0.6); if (camera.position.y < f) camera.position.y = f; return; }   // tour: free look, never below ground
  const b = cur.box, tg = controls.target;
  const pad = home.radius * 0.1;
  const before = tg.clone();
  tg.x = THREE.MathUtils.clamp(tg.x, b.min.x - pad, b.max.x + pad);
  tg.z = THREE.MathUtils.clamp(tg.z, b.min.z - pad, b.max.z + pad);
  tg.y = THREE.MathUtils.clamp(tg.y, home.ground, Math.max(b.max.y, home.ground + 0.5));
  if (!before.equals(tg)) camera.position.add(tg.clone().sub(before));
  const minY = Math.max(home.ground + Math.max(home.radius * 0.01, 0.3), 0.9);
  if (camera.position.y < minY) camera.position.y = minY;
}

// ---------- playback ----------
function setPlayLabel() {
  const label = finished ? 'Replay' : (playing ? 'Pause' : 'Play');
  ui.play.textContent = label;
  ui.play.setAttribute('aria-label', label);
}
function currentStage() {
  if (!cur || finished) return 0;
  return stageAt(t);
}
function stageAt(t) {
  // the latest stage that has started (a clip may leave gaps between stage windows)
  let cs = 0;
  for (let s = 1; s <= 9; s++) { const w = cur.windows[s]; if (w[1] > w[0] && t >= w[0] && (!cs || w[0] >= cur.windows[cs][0])) cs = s; }
  return cs;
}
let lastStage = -1;
function syncUI() {
  if (!cur) return;
  const v = Math.round((t / cur.duration) * 1000);
  if (document.activeElement !== ui.scrub || playing) ui.scrub.value = String(v);
  ui.scrub.setAttribute('aria-valuetext', Math.round((t / cur.duration) * 100) + '%');
  const s = (playing || document.activeElement === ui.scrub) ? currentStage() : 0;
  if (s !== lastStage) {
    stageButtons.forEach((b, i) => b.classList.toggle('current', i + 1 === s));
    lastStage = s;
  }
}
function seek(time) {
  if (!cur) return;
  t = THREE.MathUtils.clamp(time, 0, cur.duration);
  if (cur.action) { cur.action.time = t; cur.mixer.update(0); } else applyBuild();
  if (finished && t >= cur.duration - 1e-3) batch(cur);
  applyVisibility();
}
function play() {
  if (!cur) return;
  if (special || flight || stop >= 0 || walking || pullOn) resetView();
  if (finished || t >= cur.duration) { finished = false; seek(0); }
  playing = true; setPlayLabel();
}
function pause() { playing = false; setPlayLabel(); lastStage = -1; syncUI(); }

ui.play.addEventListener('click', () => { if (playing) pause(); else play(); });
ui.scrub.addEventListener('input', () => {
  if (!cur) return;
  if (flight || stop >= 0 || walking || pullOn) resetView();
  playing = false;
  seek((Number(ui.scrub.value) / 1000) * cur.duration);
  finished = t >= cur.duration; seek(t);
  cameraMove(true);
  setPlayLabel(); lastStage = -1; syncUI();
});
ui.reset.addEventListener('click', resetView);
ui.seg.forEach((b) => b.addEventListener('click', () => switchModel(b.dataset.model)));

// ---------- loading ----------
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
function loadModel(def) {
  return new Promise((resolve, reject) => {
    loader.load('./models/' + fileFor(def), (g) => resolve(g), (ev) => {
      const total = ev.lengthComputable ? ev.total : (def.bytes || {})[usePhoneFile ? 'phone' : 'full'];
      if (total) {
        const p = Math.min(100, Math.round((ev.loaded / total) * 100));
        ui.loadbar.style.width = p + '%';
        ui.loading.setAttribute('aria-valuenow', String(p));
      }
    }, reject);
  });
}

let switching = 0;
async function switchModel(id) {
  if (!config || (cur && cur.id === id)) return;
  const def = config.models.find((m) => m.id === id);
  if (!def) return;
  const token = ++switching;
  if (stop >= 0) tourStop(false);
  ui.seg.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.model === id)));
  let m = cache.get(id);
  if (!m) {
    ui.loadbar.style.width = '0%'; if (def.poster) $('poster').src = def.poster;
    ui.loading.classList.remove('done'); ui.actions.hidden = true;
    try {
      const g = await loadModel(def);
      m = prepare(g, def);
      cache.set(id, m);
    } catch (e) {
      if (token === switching) fail('The model could not be loaded. Please reload the page.');
      console.warn('model load failed', e && e.message);
      return;
    }
  }
  if (token !== switching) return;
  leaveModes(''); if (cur) { scene.remove(cur.root); hideDress(cur); if (cur.batches) cur.batches.forEach((b) => { b.visible = false; }); }
  cur = m; $('mname').textContent = def.label; height = m.focus.getSize(new THREE.Vector3()).y; ui.walk.disabled = !m.walk;
  scene.add(m.root);
  applyQuality();
  for (let s = 1; s <= 9; s++) {
    const empty = !m.meshes.some((r) => r.stage === s) && !(s === 3 && def.scene);
    stageButtons[s - 1].disabled = empty;
    stageButtons[s - 1].classList.toggle('empty', empty);
  }
  ui.loading.classList.add('done'); ui.actions.hidden = !ui.picker.hidden;
  ui.error.hidden = true;
  special = null; buildViews(def); camera.fov = 40; camera.updateProjectionMatrix(); setLayers(null);
  if (stop >= 0) tourStop(false);
  flight = null; ui.tour.hidden = !def.tour; ui.hint.hidden = true; hasSafe = false;
  frame(m); setDusk(dusk); openingFlight(); dress(m);
  lastStage = -1; syncUI();
  document.dispatchEvent(new CustomEvent('lr:model', { detail: id }));
}

// ---------- flights, tour, dusk, hint, spot zoom, walls (v5) ----------
const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// counts only: an event name, no data about the visitor; the host page may listen
const emit = (name) => { document.dispatchEvent(new CustomEvent('lr:count', { detail: name })); if (window.parent !== window) window.parent.postMessage({ source: 'lr3d', event: name }, '*'); };
Object.assign(ui, { dusk: $('dusk'), tour: $('tour'), hint: $('hint'), box: $('tourbox'), ttext: $('tourtext'), tcount: $('tourcount'), actions: $('actions') });
const v3 = (a) => new THREE.Vector3().fromArray(a);
let flight = null, apart = 0;                  // apart: the one-time show of a model that comes apart and closes again
function stopFlight() { if (flight) { const f = flight; flight = null; if (f.stop) f.stop(); } }
function flyTo(pos, at, fov, len, done, stop) {
  hasSafe = false;                       // the wall guard starts again from wherever a flight ends
  flight = { p0: camera.position.clone(), a0: controls.target.clone(), f0: camera.fov, p1: pos.clone(), a1: at.clone(), f1: fov, t: 0, len: calm ? 0.01 : len, done, stop };
}
function stepFlight(dt) {
  const f = flight; if (!f) return;
  f.t = Math.min(f.t + dt / f.len, 1);
  const k = f.t * f.t * f.t * (f.t * (f.t * 6 - 15) + 10);
  // an arc round the moving target, so the path doesn't cut through the form
  const at = f.a0.clone().lerp(f.a1, k);
  const s0 = new THREE.Spherical().setFromVector3(f.p0.clone().sub(f.a0)), s1 = new THREE.Spherical().setFromVector3(f.p1.clone().sub(f.a1));
  let d = s1.theta - s0.theta; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
  const s = new THREE.Spherical(s0.radius + (s1.radius - s0.radius) * k, s0.phi + (s1.phi - s0.phi) * k, s0.theta + d * k);
  controls.target.copy(at); camera.position.copy(at).add(new THREE.Vector3().setFromSpherical(s));
  camera.position.y = Math.max(camera.position.y, home.ground + 0.8);
  camera.fov = f.f0 + (f.f1 - f.f0) * k; camera.updateProjectionMatrix(); camera.lookAt(at);
  if (f.t >= 1) { flight = null; placeCamera(f.p1, f.a1); if (f.done) f.done(); }
}
// 1 · opening flight over the finished model, then the build-up plays; any touch stops the flight
function openingFlight() {
  finished = true; seek(cur.duration); playing = false; setPlayLabel();
  if (calm) { showHint(); return; }        // reduced motion: the finished model, still; Play stays available
  const off = home.pos.clone().sub(home.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.9).multiplyScalar(1.7);
  placeCamera(home.target.clone().add(off), home.target);
  flyTo(home.pos, home.target, 40, 6, () => { if (cur.def.opening === 'apart') { apart = 0.001; showHint(); return; } finished = false; seek(0); play(); showHint(); });
}
// 4 · day and dusk
let dusk = false;
const DAY = { sky: 0xdde6ea, dome: { top: 0x7fb0dc, mid: 0xb9d6ea, low: 0xdde6ea, glow: 0xfff0d0 }, sun: [0xffeacc, 3.2], hemi: [0xf3f1ec, 0xb5a48c, HEMI], env: 1.0, glow: 1, lamp: 0 };
const DSK = { sky: 0x857f9c, dome: { top: 0x1c2a55, mid: 0x5f5f8f, low: 0x857f9c, glow: 0xff9a5a, dusk: true }, sun: [0xffb691, 0.55], hemi: [0x8a9ede, 0x565a7c, 0.95], env: 0.32, glow: 3.0, lamp: 1 };
const lamps = [];
function setDusk(on) {
  dusk = on; const m = on ? DSK : DAY;
  SKY.setHex(m.sky); skyDome.userData.set(m.dome); scene.fog.color.setHex(m.sky);
  sun.color.setHex(m.sun[0]); sun.intensity = m.sun[1];
  hemi.color.setHex(m.hemi[0]); hemi.groundColor.setHex(m.hemi[1]); hemi.intensity = m.hemi[2];
  for (const rec of cache.values()) for (const r of rec.meshes) for (const mt of [].concat(r.mesh.material)) {
    if (!mt) continue;
    if (mt.envMapIntensity !== undefined) mt.envMapIntensity = m.env;
    if (/^MAT_(17|18|27)/.test(mt.name)) { if (mt.userData.e0 === undefined) mt.userData.e0 = mt.emissiveIntensity; mt.emissiveIntensity = mt.userData.e0 * m.glow; }
  }
  water.envMapIntensity = on ? 0.55 : 1.0; water.color.setHex(on ? 0x1f5f74 : 0x2f9aa3); water.roughness = on ? 0.34 : 0.06;
  if (cur && cur.dress) { for (const k of ['ground', 'plants', 'things', 'people']) cur.dress[k].traverse((o) => { if (o.material) { if (o.material.name === 'LR_P_glow') o.material.emissiveIntensity = on ? 3.2 : 0.15; else if (o.material !== water) o.material.envMapIntensity = m.env * (o.material.name === 'LR_P_leaf' ? 0.45 : /ground|solid/.test(o.material.name) ? 0.6 : 1); } }); showDress(); }
  const spots = (cur && cur.def.lamps) || [];
  for (let i = 0; i < 3; i++) {
    if (!lamps[i]) { lamps[i] = new THREE.PointLight(0xffc27a, 0, 24, 1.5); scene.add(lamps[i]); }
    if (spots[i]) lamps[i].position.fromArray(spots[i]);
    lamps[i].intensity = spots[i] ? m.lamp * 45 : 0;
  }
  ui.dusk.setAttribute('aria-pressed', String(on)); ui.dusk.setAttribute('aria-label', 'Dusk'); ui.dusk.textContent = on ? 'Day' : 'Dusk';
}
ui.dusk.addEventListener('click', () => { setDusk(!dusk); emit(dusk ? 'dusk_on' : 'dusk_off'); });
// 2 · the tour: five stops, one sentence each
let stop = -1, duskBefore = false;
function tourGo(i) {
  const T = cur.def.tour, s = T[i]; stopFlight(); stop = i;
  ui.ttext.textContent = s.text; ui.tcount.textContent = (i + 1) + ' of ' + T.length;
  $('tourprev').disabled = i === 0; $('tournext').textContent = i === T.length - 1 ? 'Finish' : 'Next';
  const want = !!s.dusk || duskBefore; if (want !== dusk) setDusk(want);
  setLayers(s.layers || null); applyVisibility(); pullTo = s.pull || 0; finished = true;
  flyTo(v3(s.pos), v3(s.at), Math.min(s.fov * (camera.aspect < 1 ? 1.3 : 1), 88), 2.8);
}
function tourStart() {
  if (!cur || !cur.def.tour) return;
  leaveModes('tour'); apart = 0; stopFlight(); hideHint(); playing = false; finished = true; seek(cur.duration); setPlayLabel(); setLayers(null); applyVisibility();
  duskBefore = dusk; userMoved = true; special = { tour: true }; fitLimits(); ui.box.hidden = false; ui.actions.hidden = true;
  emit('tour_start'); tourGo(0); $('tournext').focus({ preventScroll: true });
}
function tourStop(back) {
  if (stop < 0) return;
  stop = -1; stopFlight(); pullTo = null; if (pullK) setPull(0); setLayers(null); applyVisibility(); ui.box.hidden = true; ui.actions.hidden = false; if (dusk !== duskBefore) setDusk(duskBefore);
  if (back) flyTo(home.pos, home.target, 40, 2.4, resetView, resetView);
}
ui.tour.addEventListener('click', tourStart);
$('tourprev').addEventListener('click', () => { if (stop > 0) tourGo(stop - 1); });
$('tournext').addEventListener('click', () => { if (stop === cur.def.tour.length - 1) { emit('tour_finished'); tourStop(true); ui.tour.focus({ preventScroll: true }); } else tourGo(stop + 1); });
$('tourend').addEventListener('click', () => { tourStop(true); ui.tour.focus({ preventScroll: true }); });
// 5 · first-visit hint, gone after the first move
let moved = false;
function showHint() {
  if (moved || stop >= 0) return;
  ui.hint.textContent = window.matchMedia('(pointer: coarse)').matches ? 'Drag to turn, pinch to zoom' : 'Drag to turn, scroll to zoom'; ui.hint.hidden = false;
}
function hideHint() { if (!moved) emit('first_move'); moved = true; ui.hint.hidden = true; }
controls.addEventListener('start', () => { if (apart) { apart = 0; setPull(0); applyVisibility(); } if (!pullOn) stopFlight(); else flight = null; hideHint(); });
document.addEventListener('click', () => { if (!ui.hint.hidden) hideHint(); });
ui.scrub.addEventListener('input', () => { if (!ui.hint.hidden) hideHint(); });
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && stop >= 0) { tourStop(true); ui.tour.focus({ preventScroll: true }); }
  if (/^Arrow/.test(ev.key) && document.activeElement === ui.canvas) { stopFlight(); hideHint(); userMoved = true; }
});
// 3 · double-click goes to that spot; the camera doesn't pass through a wall
const ray = new THREE.Raycaster(); ray.layers.enableAll();
ui.canvas.addEventListener('dblclick', (ev) => {
  if (!cur || !home || stop >= 0 || walking || pullOn) return;
  const b = ui.canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2((ev.clientX - b.left) / b.width * 2 - 1, 1 - (ev.clientY - b.top) / b.height * 2), camera); ray.near = 0; ray.far = Infinity;
  const h = ray.intersectObjects(cur.meshes.filter((r) => r.shown).map((r) => r.mesh), false)[0]; if (!h) return;
  userMoved = true; hideHint();
  const p = h.point.clone().addScaledVector(camera.position.clone().sub(h.point).normalize(), Math.min(Math.max(3.5, h.distance * 0.38), h.distance));
  p.y = Math.max(p.y, home.ground + 1.6);
  flyTo(p, h.point, camera.fov, 1.1);
});
const safe = new THREE.Vector3(), safeAt = new THREE.Vector3(); let hasSafe = false;
function keepOutOfWalls() {
  const free = !cur || flight || special || playing || !hasSafe;
  if (!free) {
    const step = camera.position.clone().sub(safe), d = step.length(); if (d < 1e-3) return;
    const b = cur.focus.clone().expandByScalar(1.5);
    if (b.containsPoint(camera.position) || b.containsPoint(safe)) {
      ray.set(safe, step.normalize()); ray.near = 0; ray.far = d + 0.3;
      const walls = cur.meshes.filter((r) => r.shown && r.stage >= 6).map((r) => r.mesh);
      if (ray.intersectObjects(walls, false).length) { placeCamera(safe.clone(), safeAt.clone()); return; }
    }
  }
  safe.copy(camera.position); safeAt.copy(controls.target); hasSafe = true;
}

// ---------- loop ----------
const clock = new THREE.Clock();
function tick() {
  const dt = Math.min(clock.getDelta(), 0.1) * speed;
  if (cur && playing) {
    seek(t + dt);
    if (t >= cur.duration) { playing = false; finished = true; seek(cur.duration); setPlayLabel(); document.dispatchEvent(new Event('lr:finished')); }
  }
  if (!calm) clockU.value += dt;
  if (apart && cur) { apart += dt; const a = apart - 0.8, k = a < 0 ? 0 : a < 2.6 ? a / 2.6 : a < 4.2 ? 1 : a < 6.6 ? 1 - (a - 4.2) / 2.4 : 0; setPull(0.62 * k * k * (3 - 2 * k)); if (a > 6.6 || !finished || walking || pullOn || stop >= 0) { apart = 0; if (!pullOn && stop < 0) setPull(0); } }
  if (pullTo !== null && pullK !== pullTo) { const d = pullTo - pullK, q = dt / 2.2; setPull(Math.abs(d) <= q || calm ? pullTo : pullK + Math.sign(d) * q); }
  idle();
  if (flight) stepFlight(dt); else if (walking) stepWalk(dt); else { cameraMove(); controls.update(); clampView(); keepOutOfWalls(); }
  renderer.shadowMap.autoUpdate = playing || pullOn || pullTo !== null || !!apart;
  fogFor(); speedCheck(); slideView();
  syncUI();
  renderer.render(scene, camera);
}
function startLoop() { clock.getDelta(); renderer.setAnimationLoop(tick); }
document.addEventListener('visibilitychange', () => {
  if (document.hidden) renderer.setAnimationLoop(null); else startLoop();
});


// ================= v6: scene, walk, pull apart, picker, idle orbit =================
Object.assign(ui, { picker: $('picker'), walk: $('walk'), pull: $('pull'), walkbox: $('walkbox'), pullbox: $('pullbox'), pullr: $('pullrange'), pad: $('pad'), knob: $('knob') });
let propsP = null; const props = () => (propsP = propsP || loadGlb('./models/props.glb').then((g) => g.scene).catch((e) => { propsP = null; throw e; }));
const loadGlb = (u) => new Promise((ok, no) => loader.load(u, ok, undefined, no));
const water = waterMaterial();
let thin = 1;                                   // planting density after the speed check
async function dress(m) {
  const d = m.def.scene; if (!d || m.dress || m.dressing) return; m.dressing = true;
  try {
    const [p, site, sc, wk] = await Promise.all([props(), loadGlb('./models/' + d.site), fetch('./models/' + d.items).then((r) => r.json()), fetch('./models/' + d.walk).then((r) => r.arrayBuffer())]);
    m.walk = readWalk(wk);
    const g = buildDressing(p, site.scene, sc, { water, density: (usePhoneFile || small() ? 0.42 : 1) * thin, shadows: !small() });
    for (const k of ['ground', 'plants', 'things', 'people', 'glow']) scene.add(g[k]);
    m.dress = g; m.dressAt = performance.now(); if (cur !== m) hideDress(m);
    if (cur === m) { setDusk(dusk); applyVisibility(); ui.walk.disabled = false; }
    document.dispatchEvent(new CustomEvent('lr:dressed', { detail: m.id }));
  } catch (e) { console.warn('scene not loaded', e && e.message); } finally { m.dressing = false; }
}
function hideDress(m) { if (m && m.dress) for (const k of ['ground', 'plants', 'things', 'people', 'glow']) m.dress[k].visible = false; }
function showDress() {
  const g = cur && cur.dress; if (!g) return;
  const flat = special && (special.flat || special.noGround), w = cur.windows, from = w[3][1] > w[3][0] ? w[3][0] : w[2][1];
  g.ground.visible = !flat; g.plants.visible = g.things.visible = !flat && layerOn[3] && t >= from; g.people.visible = !flat && layerOn[3] && finished && !pullOn; g.glow.visible = g.things.visible && dusk;
}
// still model -> one mesh per layer and material
function batch(m) {
  if (m.batches) return; m.root.updateMatrixWorld(true);
  m.batches = batchModel(m.meshes, EDGE_MATERIAL); for (const b of m.batches) { b.visible = false; scene.add(b); }
  for (const r of m.meshes) r.inBatch = !(Array.isArray(r.mesh.material) || r.off);
}
const still = () => cur && cur.batches && finished && t >= cur.duration - 1e-3;
// layers float apart: how far each one rises, in building heights
const LIFT = [0, 0, 0.05, 0, 0.42, 0.74, 1.06, 1.62, 2.12, 0.14];
let pullOn = false, pullK = 0, pullTo = null, height = 8;
function setPull(k) { pullK = k; if (!cur) return; const L = cur.def.lift || LIFT; if (cur.batches) for (const b of cur.batches) b.position.y = (L[b.userData.stage] || 0) * height * k; if (document.activeElement !== ui.pullr || pullTo !== null) ui.pullr.value = String(Math.round(k * 1000)); ui.pullr.setAttribute('aria-valuetext', Math.round(k * 100) + '%'); }
function pullView() {
  const L = cur.def.lift || LIFT, pts = cur.hero.map((p) => [p[0], p[1] + (L[p[3]] || 0) * height, p[2]]), sp = new THREE.Spherical().setFromVector3(home.pos.clone().sub(home.target)); sp.phi = Math.min(sp.phi + 0.12, 1.42);
  const v = fitView(pts, new THREE.Vector3().setFromSpherical(sp), camera.aspect < 1 ? [0.95, 0.96] : [0.8, 0.94], compactQ.matches ? [50, 92] : [66, 74]); return [v.pos, v.target];
}
function startPull(k = 1) {
  if (!cur) return; leaveModes('pull'); pullOn = true; special = { tour: true }; userMoved = true; fitLimits(); finished = true; seek(cur.duration); setPlayLabel(); setLayers(null); applyVisibility();
  ui.pullbox.hidden = false; ui.actions.hidden = true; const [p, a] = pullView(); flyTo(p, a, 40, 2.4); pullTo = k; emit('pull_apart'); ui.pullr.focus({ preventScroll: true });
}
function stopPull(back = true) { if (!pullOn) { if (pullK) setPull(0); return; } pullOn = false; ui.pullbox.hidden = true; ui.actions.hidden = false; if (back) { pullTo = 0; flyTo(home.pos, home.target, 40, 2.0, () => { setPull(0); pullTo = null; resetView(); applyVisibility(); }, () => { setPull(0); pullTo = null; if (stop < 0 && !walking) resetView(); applyVisibility(); }); } else { pullTo = null; setPull(0); applyVisibility(); } }
ui.pull.addEventListener('click', () => startPull());
$('pullend').addEventListener('click', () => { stopPull(); focusBack(ui.pull); });
ui.pullr.addEventListener('input', () => { pullTo = null; setPull(Number(ui.pullr.value) / 1000); });
// walk at eye height
const focusBack = (el) => (compactQ.matches ? $('more') : el).focus({ preventScroll: true });      // the button itself is in the closed sheet on phones
let walking = null; const EYE = 1.65, held = new Set(), padV = { x: 0, y: 0 };
function startWalk() {
  if (!cur || !cur.walk) return; leaveModes('walk');
  const w = cur.def.scene.start; finished = true; seek(cur.duration); setPlayLabel(); setLayers(null); special = { tour: true }; userMoved = true; fitLimits(); applyVisibility();
  const f = cur.walk.floor(w[0], w[1]) ?? 0; walking = { x: w[0], z: w[1], yaw: THREE.MathUtils.degToRad(w[2]), pitch: 0.03, y: f, step: 0 };
  controls.enabled = false; ui.walkbox.hidden = false; ui.actions.hidden = true; ui.pad.hidden = false; document.body.classList.add('walking'); touchMode();
  $('walktip').textContent = window.matchMedia('(pointer: coarse)').matches ? 'Move with the round pad. Drag the picture to look around.' : 'Move with the arrow keys or W A S D. Drag to look around.';
  const e = walkEye(); flyTo(e.p, e.a, walkFov(), 1.8, () => { if (walking) walking.live = true; }); emit('walk_start'); ui.canvas.focus({ preventScroll: true });
}
const walkFov = () => (camera.aspect < 1 ? 78 : 62);
function walkEye() { const w = walking, p = new THREE.Vector3(w.x, w.y + EYE, w.z), c = Math.cos(w.pitch); return { p, a: p.clone().add(new THREE.Vector3(-Math.sin(w.yaw) * c, Math.sin(w.pitch), -Math.cos(w.yaw) * c).multiplyScalar(3)) }; }
function stopWalk(back = true) {
  if (!walking) return; walking = null; held.clear(); padV.x = padV.y = 0; ui.knob.style.transform = ''; controls.enabled = true; ui.walkbox.hidden = true; ui.pad.hidden = true; ui.actions.hidden = false; document.body.classList.remove('walking'); touchMode(); camera.up.set(0, 1, 0);
  if (back) flyTo(home.pos, home.target, 40, 2.2, resetView, () => { if (stop < 0 && !pullOn && !walking) resetView(); });
}
ui.walk.addEventListener('click', startWalk); $('walkend').addEventListener('click', () => { stopWalk(); focusBack(ui.walk); });
const KEYS = { ArrowUp: 'f', KeyW: 'f', ArrowDown: 'b', KeyS: 'b', ArrowLeft: 'tl', ArrowRight: 'tr', KeyA: 'l', KeyD: 'r', ShiftLeft: 'fast', ShiftRight: 'fast' };
document.addEventListener('keydown', (ev) => { if (walking && KEYS[ev.code] && !ev.ctrlKey && !ev.metaKey && !ev.altKey) { held.add(KEYS[ev.code]); ev.preventDefault(); ev.stopPropagation(); } if (ev.key === 'Escape') { if (walking) { stopWalk(); focusBack(ui.walk); } else if (pullOn) { stopPull(); focusBack(ui.pull); } } }, true);
document.addEventListener('keyup', (ev) => { if (KEYS[ev.code]) held.delete(KEYS[ev.code]); }); window.addEventListener('blur', () => held.clear());
let look = null;
ui.canvas.addEventListener('pointerdown', (ev) => { if (walking && !look) { look = { id: ev.pointerId, x: ev.clientX, y: ev.clientY }; try { ui.canvas.setPointerCapture(ev.pointerId); } catch (e) { /* a synthetic pointer */ } } });
ui.canvas.addEventListener('pointermove', (ev) => { if (!walking || !look || look.id !== ev.pointerId) return; const k = 0.0042; walking.yaw += (ev.clientX - look.x) * k; walking.pitch = THREE.MathUtils.clamp(walking.pitch + (ev.clientY - look.y) * k * 0.8, -1.1, 1.25); look.x = ev.clientX; look.y = ev.clientY; });
for (const n of ['pointerup', 'pointercancel']) ui.canvas.addEventListener(n, (ev) => { if (look && look.id === ev.pointerId) look = null; });
let padId = null; const padMove = (ev) => { const b = ui.pad.getBoundingClientRect(), R = b.width / 2; let x = (ev.clientX - b.left - R) / R, y = (ev.clientY - b.top - R) / R; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } padV.x = x; padV.y = y; ui.knob.style.transform = `translate(${x * R * 0.55}px, ${y * R * 0.55}px)`; };
ui.pad.addEventListener('pointerdown', (ev) => { padId = ev.pointerId; try { ui.pad.setPointerCapture(padId); } catch (e) { /* a synthetic pointer */ } padMove(ev); ev.preventDefault(); });
ui.pad.addEventListener('pointermove', (ev) => { if (ev.pointerId === padId) padMove(ev); });
for (const n of ['pointerup', 'pointercancel']) ui.pad.addEventListener(n, (ev) => { if (ev.pointerId === padId) { padId = null; padV.x = padV.y = 0; ui.knob.style.transform = ''; } });
function stepWalk(dt) {
  const w = walking; if (!w || !w.live) return; const h = (k) => (held.has(k) ? 1 : 0);
  w.yaw += (h('tl') - h('tr')) * 1.7 * dt; if (Math.abs(padV.x) > 0.25 && Math.abs(padV.y) < 0.35) w.yaw -= padV.x * 1.3 * dt;
  let f = h('f') - h('b') - padV.y, s = h('r') - h('l') + (Math.abs(padV.y) >= 0.35 ? padV.x * 0.8 : 0); const l = Math.hypot(f, s); if (l > 1) { f /= l; s /= l; }
  if (l > 0.08) {
    const v = (held.has('fast') ? 4.2 : 2.3) * dt, sy = Math.sin(w.yaw), cy = Math.cos(w.yaw), dx = (-sy * f + cy * s) * v, dz = (-cy * f - sy * s) * v, n = Math.max(1, Math.ceil(v / 0.12));
    for (let i = 0; i < n; i++) { const a = dx / n, b = dz / n; if (cur.walk.can(w.x + a, w.z + b, w.fl ?? w.y)) { w.x += a; w.z += b; } else if (cur.walk.can(w.x + a, w.z, w.fl ?? w.y)) w.x += a; else if (cur.walk.can(w.x, w.z + b, w.fl ?? w.y)) w.z += b; else { let go = false; for (const r of [0.6, -0.6, 1.1, -1.1]) { const c = Math.cos(r), q = Math.sin(r), p = (a * c - b * q) * 0.7, o = (a * q + b * c) * 0.7; if (cur.walk.can(w.x + p, w.z + o, w.fl ?? w.y)) { w.x += p; w.z += o; go = true; break; } } if (!go) break; } const g = cur.walk.floor(w.x, w.z); if (g !== null) w.fl = g; }
    if (!calm) w.step += v * 4.2;
  }
  if (w.fl !== undefined) w.y += (w.fl - w.y) * Math.min(1, dt * 9);
  const e = walkEye(); camera.position.copy(e.p); if (!calm) camera.position.y += Math.sin(w.step) * 0.018; controls.target.copy(e.a); camera.fov = walkFov(); camera.near = 0.06; camera.updateProjectionMatrix(); camera.lookAt(e.a);
}
function leaveModes(but) { if (but !== 'tour' && stop >= 0) tourStop(false); if (but !== 'walk') stopWalk(false); if (but !== 'pull') stopPull(false); stopFlight(); hideHint(); playing = false; if (apart) { apart = 0; if (!pullOn) setPull(0); } }
// slow orbit when nobody touches it
let lastTouch = performance.now(); for (const n of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart']) document.addEventListener(n, () => { lastTouch = performance.now(); }, { passive: true, capture: true });
controls.autoRotateSpeed = 0.42;
function idle() { controls.autoRotate = !calm && !!cur && finished && !playing && !flight && !special && !walking && !pullOn && stop < 0 && performance.now() - lastTouch > 9000; }
// the ground fades into the sky instead of ending
function fogFor() { if (!home || (special && special.flat)) return; const d = camera.position.distanceTo(home.target); scene.fog.near = d * 0.8 + 34; scene.fog.far = Math.max(d + 100, 118); }
// phones: one slim row (tour, more); everything else sits in a sheet above it
const more = $('more'), home0 = [];
function sheet(on) { document.body.classList.toggle('sheet', on); more.setAttribute('aria-expanded', String(on)); more.textContent = on ? 'Close' : 'More'; }
function arrange() {
  const c = compactQ.matches, tools = $('tools'), dock = document.querySelector('.dock');
  sheet(false);
  if (c && !home0.length) {
    for (const [el, to] of [[ui.walk, tools], [ui.pull, tools], [ui.dusk, tools], [ui.reset, tools], [document.querySelector('.switch'), dock], [document.querySelector('.foot'), $('stage')]]) { home0.push([el, el.parentNode, el.nextSibling]); to.appendChild(el); }
  } else if (!c && home0.length) while (home0.length) { const [el, p, n] = home0.pop(); p.insertBefore(el, n); }
  touchMode();
}
// inside another page an upright swipe on the picture scrolls that page; a sideways drag turns the model
function touchMode() { ui.canvas.style.touchAction = window.parent !== window && !walking ? 'pan-y' : 'none'; }
// the picture slides up while the sheet is open, so the model stays in view
let slide = 0;
function slideView() {
  const open = compactQ.matches && document.body.classList.contains('sheet'), h = ui.canvas.clientHeight, w = ui.canvas.clientWidth, i = insets();
  const goal = open ? Math.min(Math.max((h - i[1] - document.querySelector('.dock').getBoundingClientRect().top + ui.canvas.getBoundingClientRect().top) / 2, 0), h * (h > w ? 0.26 : 0.1)) : 0;
  if (slide === goal) return;
  slide = calm || Math.abs(goal - slide) < 0.5 ? goal : slide + (goal - slide) * 0.18;
  if (slide) camera.setViewOffset(w, h, 0, slide, w, h); else camera.clearViewOffset();
}
let scrubT = 0; ui.scrub.addEventListener('input', () => { document.body.classList.add('scrubbing'); clearTimeout(scrubT); scrubT = setTimeout(() => document.body.classList.remove('scrubbing'), 1100); });
more.addEventListener('click', () => sheet(!document.body.classList.contains('sheet')));
for (const el of [ui.walk, ui.pull, ui.tour, ui.reset, ...ui.seg]) el.addEventListener('click', () => sheet(false));
ui.canvas.addEventListener('pointerdown', () => sheet(false));
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && document.body.classList.contains('sheet')) { sheet(false); more.focus(); } });
compactQ.addEventListener('change', arrange); arrange();
// picker: three pictures at the start
function pick(id) { sheet(false); ui.picker.hidden = true; $('dockwrap').hidden = false; $('top').hidden = false; ui.actions.hidden = false; switchModel(id); emit('pick_' + id); ui.canvas.focus({ preventScroll: true }); }
document.querySelectorAll('.pick').forEach((b) => b.addEventListener('click', () => pick(b.dataset.model)));
$('home').addEventListener('click', () => { sheet(false); leaveModes(''); if (home) resetView(); ui.picker.hidden = false; $('dockwrap').hidden = true; $('top').hidden = true; ui.actions.hidden = true; ui.hint.hidden = true; document.querySelector('.pick').focus({ preventScroll: true }); });
// speed check: a slow device gets a lower resolution first, then fewer small plants
const fps = { n: 0, t0: 0, done: 0 };
function speedCheck() {
  if (!cur || !cur.dress || flight || playing || document.hidden || !finished) { fps.n = 0; return; }
  if (performance.now() - cur.dressAt < 1500 || fps.done >= 3) return; if (!fps.n) fps.t0 = performance.now(); fps.n++;
  const e = performance.now() - fps.t0; if (e < 2000) return; const f = fps.n / e * 1000; fps.n = 0; fps.last = f; emit('fps_' + Math.round(f));
  if (f > 27) { fps.done = 3; return; } fps.done++;
  if (fps.done === 1) { lowRes = true; resize(); } else if (fps.done === 2) { renderer.shadowMap.enabled = false; sun.castShadow = false; noShadow = true; cur.dress.plants.children.forEach((c) => { if (/grass|sage|creeper|reed|flower|shrub/.test(c.name)) c.count = Math.ceil(c.count * 0.5); }); scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((x) => { x.needsUpdate = true; }); }); }
}

// test / embed hook (read-only helpers plus a playback-rate knob for tests; no data leaves the page)
window.__lrViewer = {
  visibleMeshCount, get time() { return t; }, get duration() { return cur ? cur.duration : 0; },
  get playing() { return playing; }, get view() { return camera.position.toArray().concat(controls.target.toArray()).map((v) => +v.toFixed(3)); }, get finished() { return finished; }, get model() { return cur ? cur.id : null; },
  get mode() { return cur ? (cur.action ? 'clip' : 'build') : null; },
  get file() { return cur ? fileFor(cur.def) : null; },
  get clips() { return cur ? cur.clipNames : []; },
  get stages() { return cur ? [...new Set(cur.meshes.map((r) => r.stage))].sort((a, b) => a - b) : []; },
  get units() { return cur ? cur.units.length : 0; },
  get camAuto() { return !!(CAM_MOVE && home && home.close && !userMoved); },
  get meshTotal() { return cur ? cur.meshes.length : 0; },
  get windows() { return cur ? cur.windows.slice(1) : []; },
  // screen points (CSS px) on visible, unoccluded triangles of meshes whose material name starts with prefix
  probe(prefix, n = 40) {
    if (!cur) return [];
    const out = [], rc = new THREE.Raycaster(), rect = ui.canvas.getBoundingClientRect();
    const ms = cur.meshes.filter((r) => r.shown && [].concat(r.mesh.material).some((mt) => (mt.name || '').startsWith(prefix))).map((r) => r.mesh);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let tries = 0; tries < n * 40 && out.length < n && ms.length; tries++) {
      const m = ms[(Math.random() * ms.length) | 0], g = m.geometry, ix = g.index, pos = g.attributes.position;
      const tc = ix ? ix.count / 3 : pos.count / 3, f = (Math.random() * tc) | 0;
      const vi = (k) => (ix ? ix.getX(f * 3 + k) : f * 3 + k);
      a.fromBufferAttribute(pos, vi(0)); b.fromBufferAttribute(pos, vi(1)); c.fromBufferAttribute(pos, vi(2));
      const p = a.add(b).add(c).multiplyScalar(1 / 3).applyMatrix4(m.matrixWorld);
      const ndc = p.clone().project(camera);
      if (Math.abs(ndc.x) > 0.95 || Math.abs(ndc.y) > 0.95) continue;
      rc.setFromCamera(ndc, camera); rc.layers.enableAll();
      const hit = rc.intersectObjects(scene.children, true).find((h) => h.object.isMesh);
      if (!hit || hit.object !== m || hit.distance < p.distanceTo(camera.position) - 0.05) continue;
      out.push([rect.left + (ndc.x + 1) / 2 * rect.width, rect.top + (1 - ndc.y) / 2 * rect.height]);
    }
    return out;
  },
  freeze() { renderer.setAnimationLoop(null); renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true; },
  pose(p, a, fov, stages) { flight = null; playing = false; finished = true; seek(cur.duration); setLayers(stages || null); special = { tour: true }; fitLimits(); applyVisibility(); camera.fov = fov; camera.updateProjectionMatrix(); placeCamera(v3(p), v3(a)); renderer.render(scene, camera); },
  goView, setDusk, tourStart, tourGo, tourStop, get stop() { return stop; }, get flying() { return !!flight; }, get dusk() { return dusk; }, get fov() { return camera.fov; },
  stageAt(x) { return cur ? stageAt(x) : 0; },
  pick, startWalk, stopWalk, startPull, stopPull, setPull, get walk() { return walking ? { ...walking } : null; }, warp(x, z, yaw) { Object.assign(walking, { x, z, yaw, fl: cur.walk.floor(x, z) ?? walking.fl, live: true }); walking.y = walking.fl; flight = null; }, get pull() { return pullK; }, get dressed() { return !!(cur && cur.dress); }, get instances() { return cur && cur.dress ? cur.dress.count : 0; }, get calls() { return renderer.info.render.calls; }, get tris() { return renderer.info.render.triangles; }, get fps() { return fps.last || 0; }, steady() { fps.done = 3; }, step(n, dt = 0.05) { for (let i = 0; i < n; i++) stepWalk(dt); }, shadowsOff() { noShadow = true; resize(); }, get people() { return cur && cur.dress ? cur.dress.people.visible : false; }, get orbiting() { return controls.autoRotate; }, idleNow() { lastTouch = -1e6; }, at(x) { clockU.value = x; }, draw() { fogFor(); renderer.render(scene, camera); },
  setSpeed(x) { speed = Math.min(Math.max(Number(x) || 1, 0.1), 20); },
};

async function init() {
  try {
    const res = await fetch(CONFIG_URL, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('config ' + res.status);
    config = await res.json();
  } catch (e) {
    fail('The model could not be loaded. Please reload the page.');
    return;
  }
  buildStageButtons(config.stageLabels);
  setPlayLabel();
  resize();
  startLoop();
  const want = new URLSearchParams(location.search).get('m') || config.start;
  if (want && config.models.some((m) => m.id === want)) { pick(want); await new Promise((ok) => document.addEventListener('lr:model', ok, { once: true })); }
  document.documentElement.dataset.ready = '1';
}
init();
