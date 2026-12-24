// LifeReefs 3D viewer v6 · the scene around a model: sky, planting, people, vehicles, lights, water, walk map (session 013)
// Every figure, plant and vehicle is LifeReefs' own simple geometry (props.glb); placements come from scene_<ID>.json.
import * as THREE from './lib/three.module.min.js';

export const clockU = { value: 0 };          // seconds, shared by leaves and water
const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- sky ----------
export function makeSky() {
  const u = { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, low: { value: new THREE.Color() }, glow: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0.55, 0.5, 0.35).normalize() }, k: { value: 0 } };
  const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false, uniforms: u,
    vertexShader: 'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: 'varying vec3 d; uniform vec3 top, mid, low, glow, sunDir; uniform float k; void main(){ vec3 n = normalize(d); float y = max(n.y, 0.0); vec3 c = mix(low, mid, smoothstep(0.0, 0.11, y)); c = mix(c, top, smoothstep(0.06, 0.6, y)); float s = max(dot(normalize(vec3(n.x, n.y * 1.6, n.z)), normalize(vec3(sunDir.x, 0.08 + 0.4 * (1.0 - k), sunDir.z))), 0.0); c += glow * (pow(s, 6.0) * 0.35 + pow(s, 60.0) * 0.4) * (1.0 - smoothstep(0.0, 0.7, y) * 0.6); gl_FragColor = vec4(c, 1.0); }' });
  const s = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), m); s.frustumCulled = false; s.renderOrder = -10; s.raycast = () => {};
  s.userData.set = (o) => { for (const n of ['top', 'mid', 'low', 'glow']) { const c = new THREE.Color(o[n]); c.getRGB(c, THREE.SRGBColorSpace); u[n].value.copy(c); } u.k.value = o.dusk ? 1 : 0; };
  return s;
}

// ---------- materials ----------
const UPLEAF = (mix) => (sh) => {
  sh.uniforms.uT = clockU;
  sh.vertexShader = 'uniform float uT;\n' + sh.vertexShader
    .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  objectNormal = normalize(mix(faceforward(objectNormal, -vec3(0.0, 1.0, 0.0), objectNormal), vec3(0.0, 1.0, 0.0), ' + mix.toFixed(2) + '));')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
  #ifdef USE_INSTANCING
    vec2 wp = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
    float hh = max(position.y, 0.0); float bend = min(hh, 2.0) * min(hh, 2.0) * 0.012 + hh * 0.006;
    float gust = 0.6 + 0.4 * sin(uT * 0.31 + wp.x * 0.05);
    transformed.x += gust * bend * sin(uT * 1.15 + wp.x * 0.35 + wp.y * 0.21 + position.y);
    transformed.z += gust * bend * 0.7 * sin(uT * 0.93 + wp.y * 0.41 + position.x * 1.3);
    transformed.y += 0.012 * gust * min(hh, 1.0) * sin(uT * 2.3 + position.x * 5.0 + position.z * 4.0);
  #endif`);
  sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
};
export function waterMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: 'LR_water', color: 0x2f9aa3, roughness: 0.06, metalness: 0.0, envMapIntensity: 1.0, transparent: false });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uT = clockU;
    sh.vertexShader = 'varying vec3 vWp;\n' + sh.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>\n  vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = ('uniform float uT; varying vec3 vWp;\n' + sh.fragmentShader)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  { vec2 p = vWp.xz; vec2 g = vec2(0.0);
    vec4 W[5]; W[0] = vec4(1.7, 0.6, 1.1, 0.020); W[1] = vec4(-1.1, 2.3, 1.5, 0.018); W[2] = vec4(3.9, -2.7, 2.1, 0.013); W[3] = vec4(-5.2, -4.1, 2.7, 0.010); W[4] = vec4(7.3, 6.1, 3.3, 0.007);
    for (int i = 0; i < 5; i++) { float a = dot(W[i].xy, p) + uT * W[i].z; g += W[i].xy * W[i].w * cos(a + 0.7 * sin(a * 0.37)); }
    float far = clamp(1.0 - length(vViewPosition) / 90.0, 0.12, 1.0);
    normal = normalize((viewMatrix * vec4(normalize(vec3(-g.x * far, 1.0, -g.y * far)), 0.0)).xyz); }`)
      .replace('#include <color_fragment>', '#include <color_fragment>\n  { float c = 0.5 + 0.5 * sin(vWp.x * 2.1 + sin(vWp.z * 1.7 + uT * 0.6) * 1.4 + uT * 0.5) * sin(vWp.z * 2.4 + sin(vWp.x * 1.3 - uT * 0.45) * 1.5); diffuseColor.rgb *= 0.86 + 0.30 * pow(c, 3.0); }');
  };
  return m;
}
export function dressMaterial(mat, water) {
  if (mat.name === 'LR_P_water') return water;
  if (mat.userData.lr6) return mat;
  mat.userData.lr6 = true; mat.vertexColors = true;
  if (mat.name === 'LR_P_ground' || mat.name === 'LR_P_solid') mat.envMapIntensity = 0.6;
  if (mat.name === 'LR_P_leaf') { mat.side = THREE.DoubleSide; mat.onBeforeCompile = UPLEAF(0.42); mat.envMapIntensity = 0.45; }
  if (mat.name === 'LR_P_glow') { mat.emissive.setRGB(1, 0.76, 0.42); mat.emissiveIntensity = 0.15; }
  return mat;
}

// the packed file stores small integers; leaves need real metres for their movement
function plain(m) {
  const g = new THREE.BufferGeometry(), src = m.geometry, P = src.attributes.position, N = src.attributes.normal, C = src.attributes.color, n = P.count, p = new Float32Array(n * 3), q = new Float32Array(n * 3), v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(m.matrixWorld);
  for (let i = 0; i < n; i++) { v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld).toArray(p, i * 3); v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize().toArray(q, i * 3); }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(q, 3)); if (C) g.setAttribute('color', C); g.setIndex(src.index); return g;
}
const plainOf = new Map();
// ---------- instanced dressing ----------
const KEEP_ALL = /^(PE_|TH_|PL_tree|PL_palm)/;
export function buildDressing(props, site, sceneDef, opt) {
  const grp = { ground: new THREE.Group(), plants: new THREE.Group(), things: new THREE.Group(), people: new THREE.Group(), glow: new THREE.Group() };
  site.traverse((o) => { if (o.isMesh) { o.material = dressMaterial(o.material, opt.water); o.receiveShadow = true; o.castShadow = false; } });
  grp.ground.add(site);
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
  let n = 0;
  for (const [name, all] of Object.entries(sceneDef.items)) {
    const src = props.getObjectByName(name); if (!src) continue;
    const list = KEEP_ALL.test(name) ? all : all.filter((_, i) => ((i * 0.6180339) % 1) < opt.density);
    const meshes = []; src.traverse((o) => { if (o.isMesh) meshes.push(o); }); src.updateMatrixWorld(true);
    for (const m of meshes) {
      const mat = dressMaterial(m.material, opt.water), geo = plainOf.get(m.uuid) || plain(m), im = new THREE.InstancedMesh(geo, mat, list.length); plainOf.set(m.uuid, geo);
      list.forEach((e, i) => {
        p.set(e[0], e[2], -e[1]); q.setFromAxisAngle(up, e[3]); s.setScalar(e[4]); M.compose(p, q, s); im.setMatrixAt(i, M);
        if (name.startsWith('PL_')) { const t = e[5] || Math.sin(i * 12.9) * 0.6; c.setRGB(1 + 0.16 * t, 1 + 0.10 * t, 1 - 0.06 * t); im.setColorAt(i, c); }
      });
      im.name = name; im.castShadow = opt.shadows && !/grass|sage|creeper|reed|aloe|agave/.test(name); im.receiveShadow = true; im.computeBoundingSphere();
      im.raycast = () => {};
      (name.startsWith('PL_') ? grp.plants : name.startsWith('PE_') ? grp.people : grp.things).add(im); n += list.length;
    }
  }
  // pools of light under the path lights, seen at dusk
  const lamps = sceneDef.items.TH_lamp || [];
  if (lamps.length) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d'), l = g.createRadialGradient(32, 32, 1, 32, 32, 31);
    l.addColorStop(0, 'rgba(255,196,120,.85)'); l.addColorStop(0.35, 'rgba(255,180,100,.32)'); l.addColorStop(1, 'rgba(255,170,90,0)'); g.fillStyle = l; g.fillRect(0, 0, 64, 64);
    const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(4.4, 4.4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), lamps.length);
    lamps.forEach((e, i) => im.setMatrixAt(i, M.makeTranslation(e[0], e[2] + 0.11, -e[1]))); im.computeBoundingSphere(); im.raycast = () => {}; grp.glow.add(im); grp.glow.visible = false;
  }
  grp.count = n; return grp;
}

// ---------- one mesh per layer and material, once the model stands still: far fewer draw calls ----------
export function batchModel(meshes, edgeMat) {
  const by = new Map(), out = [], inv = new THREE.Matrix4(), nm = new THREE.Matrix3(), v = new THREE.Vector3();
  for (const r of meshes) {
    const o = r.mesh; if (Array.isArray(o.material) || o.isSkinnedMesh || o.isInstancedMesh || r.off) continue;
    const g = o.geometry, k = r.stage + '|' + o.material.uuid + '|' + (g.attributes.uv ? 1 : 0) + (g.attributes.color ? 1 : 0);
    if (!by.has(k)) by.set(k, { stage: r.stage, mat: o.material, list: [], uv: !!g.attributes.uv, col: !!g.attributes.color }); by.get(k).list.push(r);
  }
  for (const b of by.values()) {
    let nv = 0, ni = 0; for (const r of b.list) { const g = r.mesh.geometry; nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
    const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = b.uv ? new Float32Array(nv * 2) : null, C = b.col ? new Float32Array(nv * 3) : null, I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let a = 0, q = 0;
    for (const r of b.list) {
      const g = r.mesh.geometry, W = r.mesh.matrixWorld, pp = g.attributes.position, nn = g.attributes.normal, uu = g.attributes.uv, cc = g.attributes.color, flip = W.determinant() < 0; nm.getNormalMatrix(W);
      for (let i = 0; i < pp.count; i++) {
        v.fromBufferAttribute(pp, i).applyMatrix4(W).toArray(P, (a + i) * 3);
        if (nn) v.fromBufferAttribute(nn, i).applyMatrix3(nm).normalize().toArray(N, (a + i) * 3); else N[(a + i) * 3 + 1] = 1;
        if (U) { U[(a + i) * 2] = uu.getX(i); U[(a + i) * 2 + 1] = uu.getY(i); }
        if (C) { C[(a + i) * 3] = cc.getX(i); C[(a + i) * 3 + 1] = cc.getY(i); C[(a + i) * 3 + 2] = cc.getZ(i); }
      }
      const ix = g.index, c = ix ? ix.count : pp.count;
      for (let i = 0; i < c; i += 3) { const x = ix ? ix.getX(i) : i, y = ix ? ix.getX(i + 1) : i + 1, z = ix ? ix.getX(i + 2) : i + 2; I[q++] = a + x; I[q++] = a + (flip ? z : y); I[q++] = a + (flip ? y : z); }
      a += pp.count;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); if (U) g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); if (C) g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setIndex(new THREE.BufferAttribute(I, 1));
    const m = new THREE.Mesh(g, b.mat); m.castShadow = b.stage > 0; m.receiveShadow = true; m.raycast = () => {}; m.userData.stage = b.stage; out.push(m);
  }
  const L = new Map(); for (const r of meshes) if (r.line) { if (!L.has(r.stage)) L.set(r.stage, []); L.get(r.stage).push(r); }
  for (const [st, list] of L) {
    let n = 0; for (const r of list) n += r.line.geometry.attributes.position.count; const P = new Float32Array(n * 3); let a = 0;
    for (const r of list) { const pp = r.line.geometry.attributes.position; for (let i = 0; i < pp.count; i++) v.fromBufferAttribute(pp, i).applyMatrix4(r.mesh.matrixWorld).toArray(P, (a++) * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); const m = new THREE.LineSegments(g, edgeMat); m.raycast = () => {}; m.userData.stage = st; out.push(m);
  }
  return out;
}

// ---------- walk map: floor heights on a 25 cm grid, 255 = wall, water or object ----------
export function readWalk(buf) {
  const d = new DataView(buf), nx = d.getUint16(0, true), ny = d.getUint16(2, true), x0 = d.getFloat32(4, true), y0 = d.getFloat32(8, true), s = d.getFloat32(12, true), src = new Uint8Array(buf, 16), q = new Uint8Array(nx * ny);
  for (let i = 0, k = 0; i < src.length; i += 2) { q.fill(src[i], k, k + src[i + 1]); k += src[i + 1]; }
  const at = (x, z) => { const i = Math.round((x - x0) / s), j = Math.round((-z - y0) / s); return i < 0 || j < 0 || i >= nx || j >= ny ? 255 : q[j * nx + i]; };
  return { floor(x, z) { const v = at(x, z); return v === 255 ? null : v * 0.05 - 2; },
    // free when the middle and four points around the body are free and no step is higher than 65 cm
    can(x, z, from) { for (const [a, b] of [[0, 0], [0.18, 0], [-0.18, 0], [0, 0.18], [0, -0.18]]) { const v = at(x + a, z + b); if (v === 255 || Math.abs(v * 0.05 - 2 - from) > 0.65) return false; } return true; } };
}
export { calm };
