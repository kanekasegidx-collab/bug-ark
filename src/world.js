// 公園の一角（地面・草むら・木・石・水たまり・空・光）を作る
// 小人の背丈は約1。草は3〜8あり、森のように見える縮尺にしている。
import * as THREE from 'three';
import { mulberry32, clamp, lerp, damp, smoothstep, noise2, tint, mergeTinted, lowPolyMaterial } from './util.js';

/** 小人がよじ登れる高さの上限（足元から、頂上までの高さ）。これより高い物は、飛べる虫に乗って上がる */
export const MAX_CLIMB = 3.2;

export const WORLD = {
  radius: 100, // 歩ける範囲（半径）。前は62だった（面積は約2.6倍）
  puddle: { x: 26, z: 16, r: 13, waterY: -0.45 },
  tree: { x: -40, z: -36, r: 15 },
  can: { x: 30, z: -38, r: 6, len: 19, angle: 0.5 },
};

const SKY_TOP = 0x86c5ea;
const HAZE = 0xdcefd9; // 遠くのかすみ。霧と地平線の色をそろえる

/** 地面の高さ。見た目の地面も、キャラクターの足元も、この関数ひとつで決まる。 */
export function heightAt(x, z) {
  let h =
    Math.sin(x * 0.07) * 0.5 +
    Math.cos(z * 0.09) * 0.45 +
    Math.sin((x + z) * 0.045) * 0.6 +
    Math.sin(x * 0.21 + 1.3) * Math.cos(z * 0.19) * 0.16;
  const p = WORLD.puddle;
  const d = Math.hypot(x - p.x, z - p.z);
  if (d < 18) {
    // 水たまりのまわりは平らにして、中心に向かってくぼませる
    h = lerp(h, 0, smoothstep(18, 12, d)) - 1.3 * smoothstep(13, 5, d);
  }
  return h;
}

/** 草むらの濃さ（0〜1）。0.42より大きい場所に草が生える。小さい場所は土の道になる。 */
function grassMask(x, z) {
  return noise2(x * 0.045 + 3.1, z * 0.045 + 7.7) * 0.75 + noise2(x * 0.13 + 11.3, z * 0.13 + 2.9) * 0.25;
}

const GRASS_CLUMPS = 6000; // 草のかたまりの数（広さに合わせてふやした）
const GRASS_CELL = 42; // 草をまとめるブロックの大きさ

// ---- 草や葉っぱ用のシェーダー調整（風でゆれる／カメラの近くでは透ける）----
const foliageUniforms = {
  uTime: { value: 0 },
  uFocusDist: { value: 7.5 },
  uHero: { value: new THREE.Vector2() }, // 小人（または乗っている虫）の位置
  uHeroR: { value: 2.4 }, // この半径の中に根元がある草は、まるごと見えなくする
};

function patchFoliage(material, { wind = false, hero = true } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = foliageUniforms.uTime;
    shader.uniforms.uFocusDist = foliageUniforms.uFocusDist;
    shader.uniforms.uHero = foliageUniforms.uHero;
    shader.uniforms.uHeroR = foliageUniforms.uHeroR;
    // 草の根元が小人の近くにあるかどうかを、頂点側で計算して渡す（1本の草がまるごと同じ濃さで消える）
    const heroVertex = !hero
      ? '\n        vHeroKeep = 1.0;'
      : `
        #ifdef USE_INSTANCING
          vec2 rootXZ = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
        #else
          vec2 rootXZ = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
        #endif
        vHeroKeep = smoothstep(uHeroR, uHeroR + 2.2, distance(rootXZ, uHero));`;
    const sway = wind
      ? `
        #ifdef USE_INSTANCING
          float swayPhase = uTime * 1.5 + instanceMatrix[3].x * 0.31 + instanceMatrix[3].z * 0.27;
          float swayAmt = position.y * position.y;
          transformed.x += sin(swayPhase) * 0.55 * swayAmt;
          transformed.z += cos(swayPhase * 0.8) * 0.06 * swayAmt;
        #endif`
      : '';
    shader.vertexShader = 'uniform float uTime;\nuniform vec2 uHero;\nuniform float uHeroR;\nvarying float vHeroKeep;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>${sway}${heroVertex}`
    );
    // 小人とカメラの間にある草が視界をふさがないよう、画面中央の「のぞき窓」に入る手前の草だけを
    // 網目状に透かす。画面の端の草は残るので、草むらの中にいる雰囲気は保たれる。
    shader.fragmentShader = 'uniform float uFocusDist;\nvarying float vHeroKeep;\n' + shader.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
      {
        float depth = vViewPosition.z;
        vec2 off = vec2(vViewPosition.x, (vViewPosition.y + 0.07 * depth) * 0.85);
        float outsideWindow = smoothstep(0.24, 0.48, length(off) / max(depth, 0.01));
        float beyondHero = smoothstep(uFocusDist - 2.6, uFocusDist - 0.9, depth);
        float keep = max(outsideWindow, beyondHero) * smoothstep(0.5, 2.0, length(vViewPosition)) * vHeroKeep;
        float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (keep < ign) discard;
      }`
    );
  };
  material.customProgramCacheKey = () => `foliage-${wind ? 'w' : 'n'}-${hero ? 'h' : 'n'}`;
  return material;
}

// ---- 部品づくり ----

function makeSky() {
  const geo = new THREE.SphereGeometry(400, 20, 12);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const top = new THREE.Color(SKY_TOP);
  const haze = new THREE.Color(HAZE);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = smoothstep(0.0, 0.42, pos.getY(i) / 400); // 低いところから青くして、空を高く見せる
    c.copy(haze).lerp(top, t);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const sky = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -10;
  sky.frustumCulled = false;

  // 高いところに浮かぶ雲（空の高さを感じられるように）。空と一緒にカメラについてくるので、近づいても大きくならない
  const cloudRng = mulberry32(77);
  const cloudParts = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + cloudRng() * 0.5;
    const dist = 210 + cloudRng() * 110;
    const y = 120 + cloudRng() * 90;
    const size = 26 + cloudRng() * 22;
    for (let k = 0; k < 4; k++) {
      const puff = new THREE.IcosahedronGeometry(size * (0.55 + cloudRng() * 0.45), 1);
      puff.scale(1.5, 0.5, 1);
      puff.rotateY(a);
      puff.translate(Math.cos(a) * dist + (k - 1.5) * size * 0.9 * Math.sin(a), y + cloudRng() * size * 0.25, Math.sin(a) * dist - (k - 1.5) * size * 0.9 * Math.cos(a));
      cloudParts.push(tint(puff, 0xdfe9f2, 0xffffff));
    }
  }
  const clouds = new THREE.Mesh(mergeTinted(cloudParts), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, depthWrite: false }));
  clouds.renderOrder = -9;
  clouds.frustumCulled = false;
  sky.add(clouds);
  return sky;
}

function makeTerrain() {
  const size = 360;
  const seg = 150;
  let geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  geo = geo.toNonIndexed();
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const grassA = new THREE.Color(0x6aa646);
  const grassB = new THREE.Color(0x8fc257);
  const dirt = new THREE.Color(0xa98a5a);
  const mud = new THREE.Color(0x6f5f44);
  const far = new THREE.Color(0x4f8a3c);
  const c = new THREE.Color();
  const p = WORLD.puddle;
  // 面（三角形）ごとに1色で塗ると、ローポリらしい見た目になる
  for (let i = 0; i < pos.count; i += 3) {
    let cx = 0;
    let cz = 0;
    for (let k = 0; k < 3; k++) {
      const x = pos.getX(i + k);
      const z = pos.getZ(i + k);
      pos.setY(i + k, heightAt(x, z));
      cx += x / 3;
      cz += z / 3;
    }
    const m = grassMask(cx, cz);
    c.copy(grassA).lerp(grassB, noise2(cx * 0.3, cz * 0.3));
    c.lerp(dirt, smoothstep(0.46, 0.34, m) * 0.85);
    const dPuddle = Math.hypot(cx - p.x, cz - p.z);
    c.lerp(mud, smoothstep(15, 9, dPuddle));
    c.lerp(far, smoothstep(WORLD.radius - 2, WORLD.radius + 10, Math.hypot(cx, cz)));
    c.multiplyScalar(0.93 + noise2(cx * 1.7 + 40, cz * 1.7) * 0.14);
    for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (i + k) * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, lowPolyMaterial());
  mesh.receiveShadow = true;
  return mesh;
}

function makeWater() {
  const p = WORLD.puddle;
  const geo = new THREE.CircleGeometry(p.r + 1, 28);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshLambertMaterial({ color: 0x6fb7d6, transparent: true, opacity: 0.72 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(p.x, p.waterY, p.z);
  return mesh;
}

function makeRockGeometry() {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // 位置から決まるノイズでゆがめる（同じ頂点は同じだけ動くので、すき間ができない）
    const k = 0.78 + noise2(x * 2.3 + y * 1.7, z * 2.3 - y * 1.1) * 0.44;
    pos.setXYZ(i, x * k, y * k, z * k);
  }
  return tint(geo, 0x7f817c, 0xb0b0a6);
}

// 大きな木の幹の形（12角形の柱を、上にいくほど細くして、少しでこぼこさせたもの）
const TRUNK = { top: 11.5, height: 160, sides: 12, rows: 10, lift: 78 };
const trunkBump = (sin, cos, y) => 0.94 + noise2(sin * 1.6 + 9 + y * 0.02, cos * 1.6 + y * 0.07) * 0.14;
/** 幹の角（何番目の角か・何段目か）の、中心からの距離 */
function trunkCorner(i, j) {
  const v = j / TRUNK.rows;
  const y = TRUNK.height / 2 - v * TRUNK.height;
  const th = (i / TRUNK.sides) * Math.PI * 2;
  return lerp(TRUNK.top, WORLD.tree.r, v) * trunkBump(Math.sin(th), Math.cos(th), y);
}
/**
 * 幹の表面までの距離を返す。虫が幹につかまるときに使う。
 * angle は幹の中心から見た向き（x = sin, z = cos）、y は世界での高さ。
 */
export function trunkSurface(angle, y) {
  const t = WORLD.tree;
  const baseY = heightAt(t.x, t.z) - 2;
  const yLocal = clamp(y - baseY - TRUNK.lift, -TRUNK.height / 2, TRUNK.height / 2);
  const turn = Math.PI * 2;
  const u = ((((angle / turn) % 1) + 1) % 1) * TRUNK.sides;
  const i0 = Math.floor(u) % TRUNK.sides;
  const i1 = (i0 + 1) % TRUNK.sides;
  const vr = ((TRUNK.height / 2 - yLocal) / TRUNK.height) * TRUNK.rows;
  const j0 = Math.min(TRUNK.rows - 1, Math.floor(vr));
  const g = vr - j0;
  const ra = lerp(trunkCorner(i0, j0), trunkCorner(i0, j0 + 1), g);
  const rb = lerp(trunkCorner(i1, j0), trunkCorner(i1, j0 + 1), g);
  // となり合う2つの角を結ぶ平らな面の上で、その向きにある点までの距離
  const span = turn / TRUNK.sides;
  const phi = (u - Math.floor(u)) * span;
  return (ra * rb * Math.sin(span)) / (ra * Math.sin(phi) + rb * Math.sin(span - phi));
}

function makeTree(rng) {
  const t = WORLD.tree;
  const parts = [];
  const trunk = new THREE.CylinderGeometry(TRUNK.top, t.r, TRUNK.height, TRUNK.sides, TRUNK.rows, true);
  const tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i);
    const y = tp.getY(i);
    const z = tp.getZ(i);
    const rr = Math.hypot(x, z) || 1;
    const k = trunkBump(x / rr, z / rr, y);
    tp.setXYZ(i, x * k, y, z * k);
  }
  trunk.translate(0, TRUNK.lift, 0);
  parts.push(tint(trunk, 0x6b4d33, 0x8a6a48));
  const colliders = [{ x: t.x, z: t.z, r: t.r + 0.3 }];
  // 地面をはう根っこ
  const rootCount = 7;
  for (let i = 0; i < rootCount; i++) {
    const a = (i / rootCount) * Math.PI * 2 + rng() * 0.5;
    const len = 13 + rng() * 6;
    const root = new THREE.ConeGeometry(3 + rng(), len, 6);
    root.rotateZ(-Math.PI / 2); // 先端を+X向きに寝かせる
    root.rotateZ(-0.09);
    root.translate(t.r - 3 + len / 2, 1.1, 0);
    root.rotateY(-a);
    parts.push(tint(root, 0x6b4d33));
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    colliders.push({ x: t.x + dx * (t.r + 2.5), z: t.z + dz * (t.r + 2.5), r: 2.6 });
    colliders.push({ x: t.x + dx * (t.r + 6.5), z: t.z + dz * (t.r + 6.5), r: 1.7 });
  }
  const mesh = new THREE.Mesh(mergeTinted(parts), lowPolyMaterial());
  mesh.position.set(t.x, heightAt(t.x, t.z) - 2, t.z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, colliders };
}

function makeCanopyAndFarTrees(rng) {
  const group = new THREE.Group();
  const t = WORLD.tree;
  const leafGeo = tint(new THREE.IcosahedronGeometry(1, 1), 0x2f6b3a, 0x5b9a4a);
  const mat = lowPolyMaterial();
  const blobs = [
    [t.x, 150, t.z, 60], [t.x + 45, 138, t.z + 20, 44], [t.x + 10, 132, t.z + 55, 48],
    [t.x - 40, 140, t.z + 30, 46], [t.x + 60, 150, t.z - 35, 50],
    [110, 150, 70, 62], [-80, 150, 120, 58],
  ];
  for (const [x, y, z, s] of blobs) {
    const m = new THREE.Mesh(leafGeo, mat);
    m.position.set(x, y, z);
    m.scale.set(s, s * 0.6, s);
    m.rotation.y = rng() * 6;
    group.add(m);
  }
  // 遠くに立つ別の木の幹（奥行きを出す）
  const trunkGeo = tint(new THREE.CylinderGeometry(12, 15, 170, 10, 1, true), 0x5f4630, 0x7c5f42);
  for (const [x, z] of [[110, 70], [-80, 120]]) {
    const m = new THREE.Mesh(trunkGeo, mat);
    m.position.set(x, 80, z);
    group.add(m);
  }
  // 公園のベンチ（巨大に見える）
  const benchParts = [];
  for (const [bx, bz] of [[-70, -8], [70, -8], [-70, 22], [70, 22]]) {
    const leg = new THREE.BoxGeometry(7, 70, 7);
    leg.translate(bx, 35, bz);
    benchParts.push(tint(leg, 0x3c4044));
  }
  for (let i = 0; i < 4; i++) {
    const slat = new THREE.BoxGeometry(170, 4, 9);
    slat.translate(0, 72, -10 + i * 11.5);
    benchParts.push(tint(slat, 0x9a6b3f));
  }
  const bench = new THREE.Mesh(mergeTinted(benchParts), mat);
  bench.position.set(15, -2, -135);
  bench.rotation.y = 0.12;
  group.add(bench);
  return group;
}

function makeCan() {
  const c = WORLD.can;
  const parts = [];
  parts.push(tint(new THREE.CylinderGeometry(c.r, c.r, c.len * 0.56, 18, 1, true), 0xe07b39));
  const bandA = new THREE.CylinderGeometry(c.r, c.r, c.len * 0.2, 18, 1, true);
  bandA.translate(0, c.len * 0.38, 0);
  parts.push(tint(bandA, 0xf3ead2));
  const bandB = new THREE.CylinderGeometry(c.r, c.r, c.len * 0.2, 18, 1, true);
  bandB.translate(0, -c.len * 0.38, 0);
  parts.push(tint(bandB, 0xf3ead2));
  for (const s of [1, -1]) {
    const rim = new THREE.CylinderGeometry(c.r * 0.86, c.r, c.len * 0.04, 18, 1, false);
    if (s < 0) rim.rotateX(Math.PI);
    rim.translate(0, s * c.len * 0.5, 0);
    parts.push(tint(rim, 0xc4c8cc));
  }
  const mesh = new THREE.Mesh(mergeTinted(parts), lowPolyMaterial());
  mesh.rotation.z = Math.PI / 2;
  const holder = new THREE.Group();
  holder.add(mesh);
  holder.rotation.y = c.angle;
  holder.position.set(c.x, heightAt(c.x, c.z) + c.r - 0.6, c.z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const colliders = [];
  const ax = Math.cos(c.angle);
  const az = -Math.sin(c.angle);
  for (const tt of [-7.2, -2.4, 2.4, 7.2]) {
    const cx = c.x + ax * tt;
    const cz = c.z + az * tt;
    // 缶の上に乗れる：円のまんなかが頂上で、ふちに向かってなだらかに下がる（細長い缶の背が、ほぼ平らに続くよう指数を大きくする）
    colliders.push({ x: cx, z: cz, r: c.r * 0.97, base: heightAt(cx, cz), top: heightAt(cx, cz) + 2 * c.r - 0.7, pow: 4, climbable: true });
  }
  return { mesh: holder, colliders };
}

function makeBladeGeometry() {
  // 草1本。表と裏を別の面として持ち、どちらから見ても明るさが変わらないよう法線を上向きにする
  const bl = [-0.5, 0, 0];
  const br = [0.5, 0, 0];
  const ml = [-0.34, 0.52, 0.05];
  const mr = [0.34, 0.52, 0.05];
  const tip = [0.06, 1, 0.2];
  const tris = [bl, br, mr, bl, mr, ml, ml, mr, tip];
  const verts = [];
  for (const v of tris) verts.push(...v);
  for (let i = tris.length - 1; i >= 0; i--) verts.push(...tris[i]); // 裏面
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  const n = verts.length / 3;
  const normals = new Float32Array(n * 3);
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    normals[i * 3 + 1] = 1;
    const shade = 0.5 + 0.5 * verts[i * 3 + 1];
    colors.set([shade, shade, shade], i * 3);
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function makeCloverGeometry() {
  const parts = [];
  const stem = new THREE.CylinderGeometry(0.04, 0.06, 1, 5, 1, true);
  stem.translate(0, 0.5, 0);
  parts.push(tint(stem, 0x6fae5a));
  for (let i = 0; i < 3; i++) {
    const leaf = new THREE.CircleGeometry(0.42, 6);
    leaf.rotateX(-Math.PI / 2);
    leaf.rotateZ(-0.22);
    leaf.translate(0.36, 0.98, 0);
    leaf.rotateY((i / 3) * Math.PI * 2);
    parts.push(tint(leaf, i === 0 ? 0x4c9a48 : 0x57a650));
  }
  return mergeTinted(parts);
}

function makeDandelionGeometry(h) {
  const parts = [];
  const stalk = new THREE.CylinderGeometry(0.1, 0.16, h, 6, 1, true);
  stalk.translate(0, h / 2, 0);
  parts.push(tint(stalk, 0x7fb35a));
  const base = new THREE.ConeGeometry(0.75, 1.0, 7);
  base.rotateX(Math.PI);
  base.translate(0, h + 0.1, 0);
  parts.push(tint(base, 0x5c9a48));
  const head = new THREE.IcosahedronGeometry(1.3, 1);
  head.scale(1, 0.72, 1);
  head.translate(0, h + 1.1, 0);
  parts.push(tint(head, 0xe9b520, 0xffdf4a));
  // 根元に広がるギザギザの葉
  for (let i = 0; i < 6; i++) {
    const leaf = new THREE.BufferGeometry();
    const L = 3.6;
    const pts = [0, 0.05, 0, 0.5, 0.35, L * 0.45, -0.5, 0.35, L * 0.45, 0.5, 0.35, L * 0.45, 0, 0.12, L, -0.5, 0.35, L * 0.45];
    leaf.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    leaf.rotateY((i / 6) * Math.PI * 2 + 0.3);
    parts.push(tint(leaf, 0x3f8a3f));
  }
  return mergeTinted(parts);
}

function makeBigMushroomGeometry(h, capR) {
  const parts = [];
  const stem = new THREE.CylinderGeometry(capR * 0.22, capR * 0.32, h, 7, 1, true);
  stem.translate(0, h / 2, 0);
  parts.push(tint(stem, 0xd9cdb0, 0xf2ead6));
  const cap = new THREE.SphereGeometry(capR, 9, 4, 0, Math.PI * 2, 0, Math.PI / 2);
  cap.scale(1, 0.62, 1);
  cap.translate(0, h - 0.05, 0);
  parts.push(tint(cap, 0xa9442f, 0xd0633f));
  const under = new THREE.CircleGeometry(capR, 9);
  under.rotateX(Math.PI / 2);
  under.translate(0, h - 0.05, 0);
  parts.push(tint(under, 0xe8dcc0));
  return mergeTinted(parts);
}

export function makeLeafShapeGeometry() {
  // 葉っぱの形（中央の葉脈で少し折れている）
  const pts = [];
  const outline = [[0, -1], [0.34, -0.55], [0.5, -0.05], [0.4, 0.45], [0, 1]];
  for (let i = 0; i < outline.length - 1; i++) {
    const [x0, z0] = outline[i];
    const [x1, z1] = outline[i + 1];
    for (const s of [1, -1]) {
      const a = [0, 0.1, z0];
      const b = [s * x0, 0, z0];
      const c = [s * x1, 0, z1];
      const d = [0, 0.1, z1];
      const quad = s > 0 ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
      for (const v of quad) pts.push(...v);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return geo;
}

function makePollenTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 32;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(cv);
}

// ---- 世界を組み立てる ----

export function createWorld(scene) {
  const rng = mulberry32(20261112);
  const colliders = []; // 通り抜けできない円（x, z, 半径）
  const p = WORLD.puddle;

  scene.fog = new THREE.Fog(HAZE, 40, 235);
  scene.background = new THREE.Color(HAZE);
  const sky = makeSky();
  scene.add(sky);

  const hemi = new THREE.HemisphereLight(0xe4f4ff, 0x6b7a48, 1.25);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0cf, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -36; sc.right = 36; sc.top = 36; sc.bottom = -36; sc.near = 10; sc.far = 220;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.06;
  scene.add(sun);
  scene.add(sun.target);
  const sunDir = new THREE.Vector3(0.45, 0.78, 0.36).normalize();

  scene.add(makeTerrain());
  // 高く飛んだときに地面の端が見えないよう、遠くまで続く平らな地面を下に敷いておく
  const farGround = new THREE.Mesh(new THREE.CircleGeometry(900, 28).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x4f8a3c }));
  farGround.position.y = -2.6;
  scene.add(farGround);
  scene.add(makeWater());

  const tree = makeTree(rng);
  scene.add(tree.mesh);
  colliders.push(...tree.colliders);
  scene.add(makeCanopyAndFarTrees(rng));

  const can = makeCan();
  scene.add(can.mesh);
  colliders.push(...can.colliders);

  // 石（小人から見ると大岩）
  const rockGeo = makeRockGeometry();
  const rockMat = lowPolyMaterial();
  const rocks = [
    [8, -10, 2.2], [-12, 9, 1.6], [14, 22, 2.8], [38, 8, 3.4], [34, 28, 2.4], [18, 30, 1.8],
    [-22, 26, 3.0], [-30, 5, 1.4], [5, -34, 2.6], [-8, -28, 1.8], [46, -12, 2.2], [-46, 18, 2.6],
    [-14, 44, 2.2], [20, -18, 1.3], [40, 30, 1.5], [-34, 40, 1.7],
  ];
  // 広げた外側の地面にも、石を置く（場所は固定の乱数で決める。木や缶・水たまりに近い所は避ける）
  const farRng = mulberry32(5150);
  for (let i = 0, placed = 0; i < 400 && placed < 22; i++) {
    const a = farRng() * Math.PI * 2;
    const d = 58 + farRng() * 38;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const sz = 1.2 + farRng() * 1.7;
    if (Math.hypot(x - WORLD.tree.x, z - WORLD.tree.z) < WORLD.tree.r + 8) continue;
    if (Math.hypot(x - WORLD.can.x, z - WORLD.can.z) < 16) continue;
    if (Math.hypot(x - WORLD.puddle.x, z - WORLD.puddle.z) < WORLD.puddle.r + 6) continue;
    if (rocks.some(([rx, rz, rs]) => Math.hypot(x - rx, z - rz) < rs + sz + 3)) continue;
    rocks.push([x, z, sz]);
    placed++;
  }
  for (const [x, z, s] of rocks) {
    const m = new THREE.Mesh(rockGeo, rockMat);
    m.position.set(x, heightAt(x, z) + s * 0.22, z);
    m.scale.set(s, s * (0.55 + rng() * 0.2), s * (0.85 + rng() * 0.25));
    m.rotation.y = rng() * Math.PI * 2;
    m.castShadow = true;
    m.receiveShadow = true;
    scene.add(m);
    // 石の上に乗れる：見た目の石の頂上の高さを、当たり判定にも使う
    m.updateMatrixWorld();
    const topY = new THREE.Box3().setFromObject(m).max.y;
    const base = heightAt(x, z);
    colliders.push({ x, z, r: s * 0.9, base, top: Math.max(base + 0.4, topY - 0.12), pow: 2.5, climbable: true });
  }

  // ---- 石や缶の上面（乗れる場所）----
  // 乗れる物は、円の中心が頂上、ふちが地面の高さになる、ふくらんだ形として扱う
  const surf = (c, d) => c.base + (c.top - c.base) * (1 - Math.pow(Math.min(1, d / c.r), c.pow));
  /** (x,z) にある、乗れる物の上面の高さ（なければ -Infinity） */
  const surfaceTop = (x, z) => {
    let best = -Infinity;
    for (const c of colliders) {
      if (c.top === undefined) continue;
      const d = Math.hypot(x - c.x, z - c.z);
      if (d < c.r) best = Math.max(best, surf(c, d));
    }
    return best;
  };
  /** 足の高さ y の人が (x,z) に立ったときの、足元の高さ。上面より十分上にいるときだけ、上面に乗る */
  const floorAt = (x, z, y) => {
    const g = heightAt(x, z);
    const s = surfaceTop(x, z);
    return s > g && y >= s - 0.6 ? s : g;
  };
  /**
   * 乗れる物に向かって押しつけているとき、よじ登れる場所を返す（なければ null）。
   * (dirX,dirZ) は進もうとしている向き。足の高さ footY から、頂上まで届く物だけが対象。
   */
  const climbSpot = (pos, radius, dirX, dirZ, footY) => {
    for (const c of colliders) {
      if (!c.climbable || c.top - footY > MAX_CLIMB) continue; // 高すぎる物は、よじ登れない
      const dx = c.x - pos.x;
      const dz = c.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d > c.r + radius + 0.25 || d < 1e-3 || footY >= c.top - 0.3) continue;
      if ((dx * dirX + dz * dirZ) / d < 0.4) continue;
      const k = (c.r * 0.5) / d;
      const x = c.x - dx * k;
      const z = c.z - dz * k;
      return { x, z, y: surfaceTop(x, z), height: c.top - footY };
    }
    return null;
  };

  /** 押している先に、高すぎて登れない物があるか（「高すぎて登れない」の案内に使う） */
  const tooHighAhead = (pos, radius, dirX, dirZ, footY) => {
    for (const c of colliders) {
      if (!c.climbable || c.top - footY <= MAX_CLIMB) continue;
      const dx = c.x - pos.x;
      const dz = c.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d > c.r + radius + 0.25 || d < 1e-3) continue;
      if ((dx * dirX + dz * dirZ) / d < 0.4) continue;
      return true;
    }
    return false;
  };

  const inPuddle = (x, z, margin = 0) => Math.hypot(x - p.x, z - p.z) < 10.5 + margin;
  const isFree = (x, z, margin = 0) => {
    if (Math.hypot(x, z) > WORLD.radius - 1) return false;
    for (const c of colliders) if (Math.hypot(x - c.x, z - c.z) < c.r + margin) return false;
    return true;
  };
  /** 条件に合う空き地をランダムに1つ探す */
  const findSpot = (r, { margin = 1, minR = 0, maxR = WORLD.radius - 4, avoidPuddle = true, test = null } = {}) => {
    for (let i = 0; i < 200; i++) {
      const a = r() * Math.PI * 2;
      const d = lerp(minR, maxR, Math.sqrt(r()));
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (!isFree(x, z, margin)) continue;
      if (avoidPuddle && inPuddle(x, z, 2)) continue;
      if (test && !test(x, z)) continue;
      return { x, z };
    }
    return { x: 0, z: 0 };
  };

  // 草むら：内側（影あり）と、外周の壁になる背の高い草（影なし）
  const bladeGeo = makeBladeGeometry();
  const grassMat = patchFoliage(new THREE.MeshLambertMaterial({ vertexColors: true }), { wind: true });
  const inner = [];
  const outer = [];
  const greens = [0x5fa83f, 0x74b84a, 0x4f9a3c, 0x86c456, 0x68ad44].map((h) => new THREE.Color(h));
  for (let i = 0; i < GRASS_CLUMPS; i++) {
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng()) * (WORLD.radius + 20);
    const cx = Math.cos(a) * d;
    const cz = Math.sin(a) * d;
    const isOuter = d > WORLD.radius;
    if (!isOuter) {
      if (grassMask(cx, cz) < 0.42) continue;
      if (d < 5.5 || inPuddle(cx, cz, 1.5)) continue;
      let blocked = false;
      for (const c of colliders) if (Math.hypot(cx - c.x, cz - c.z) < c.r + 0.6) { blocked = true; break; }
      if (blocked) continue;
    }
    const n = 5 + Math.floor(rng() * 5);
    const col = greens[Math.floor(rng() * greens.length)];
    for (let k = 0; k < n; k++) {
      const ba = rng() * Math.PI * 2;
      const bd = rng() * (isOuter ? 1.6 : 0.95);
      (isOuter ? outer : inner).push({
        x: cx + Math.cos(ba) * bd,
        z: cz + Math.sin(ba) * bd,
        rot: rng() * Math.PI * 2,
        w: 0.34 + rng() * 0.36,
        h: isOuter ? 8 + rng() * 6 : 2.8 + rng() * 5,
        col,
        tone: 0.85 + rng() * 0.3,
      });
    }
  }
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const grassShuffle = mulberry32(31337);
  // 草は、地面を四角いブロックに区切って、ブロックごとの塊にする。
  // 画面に入っていないブロックは描かれず、遠いブロックは草の本数をへらす（風でゆれる見た目はそのまま）。
  let lodTick = 0;
  const grassChunks = [];
  const buildGrass = (list, { shadow = false } = {}) => {
    const cells = new Map();
    for (const b of list) {
      const key = `${Math.floor(b.x / GRASS_CELL)},${Math.floor(b.z / GRASS_CELL)}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(b);
    }
    for (const part of cells.values()) {
      // 本数をへらしても全体にまばらに残るよう、順番をまぜておく（まぜ方は固定）
      for (let i = part.length - 1; i > 0; i--) {
        const j = Math.floor(grassShuffle() * (i + 1));
        [part[i], part[j]] = [part[j], part[i]];
      }
      const mesh = new THREE.InstancedMesh(bladeGeo, grassMat, part.length);
      let cx = 0, cz = 0;
      part.forEach((b, i) => {
        dummy.position.set(b.x, heightAt(b.x, b.z) - 0.05, b.z);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.w, b.h, b.h * 0.6);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, tmpColor.copy(b.col).multiplyScalar(b.tone));
        cx += b.x; cz += b.z;
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.boundingSphere.radius += 5; // 風でゆれるぶんの余白
      mesh.frustumCulled = true;
      mesh.castShadow = shadow;
      scene.add(mesh);
      grassChunks.push({ mesh, full: part.length, cx: cx / part.length, cz: cz / part.length, inner: shadow, shadow });
    }
  };
  buildGrass(inner, { shadow: true });
  buildGrass(outer);

  // クローバー（小人には日傘くらいの大きさ）
  const cloverMat = patchFoliage(lowPolyMaterial({ side: THREE.DoubleSide }));
  const cloverCount = 110;
  const clovers = new THREE.InstancedMesh(makeCloverGeometry(), cloverMat, cloverCount);
  let center = { x: 0, z: 0 };
  for (let i = 0; i < cloverCount; i++) {
    // 6本ずつ、かたまって生える
    if (i % 6 === 0) center = findSpot(rng, { margin: 1.5, minR: 6 });
    const a = rng() * Math.PI * 2;
    const d = rng() * 2.6;
    const x = center.x + Math.cos(a) * d;
    const z = center.z + Math.sin(a) * d;
    const s = 1.3 + rng() * 1.5;
    dummy.position.set(x, heightAt(x, z) - 0.03, z);
    dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    clovers.setMatrixAt(i, dummy.matrix);
  }
  clovers.castShadow = true;
  clovers.frustumCulled = false;
  scene.add(clovers);

  // タンポポ（見上げる高さ）
  const flowerMat = patchFoliage(lowPolyMaterial({ side: THREE.DoubleSide }), { hero: false }); // タンポポは当たり判定があるので消さない
  for (let i = 0; i < 9; i++) {
    const s = findSpot(rng, { margin: 2.5, minR: 9 });
    const m = new THREE.Mesh(makeDandelionGeometry(8.5 + rng() * 5), flowerMat);
    m.position.set(s.x, heightAt(s.x, s.z) - 0.05, s.z);
    m.rotation.set((rng() - 0.5) * 0.14, rng() * 6, (rng() - 0.5) * 0.14);
    m.castShadow = true;
    scene.add(m);
    colliders.push({ x: s.x, z: s.z, r: 0.25 });
  }

  // 木の根元の大きなキノコ
  const t = WORLD.tree;
  const toCenter = Math.atan2(-t.z, -t.x);
  const mushMat = lowPolyMaterial();
  const mushrooms = []; // 殴って素材を集められる、大きなキノコ
  for (let i = 0; i < 7; i++) {
    const a = toCenter + (i - 3) * 0.26 + (rng() - 0.5) * 0.12;
    const d = t.r + 6 + rng() * 7;
    const x = t.x + Math.cos(a) * d;
    const z = t.z + Math.sin(a) * d;
    if (!isFree(x, z, 0.8)) continue;
    const capR = 1.3 + rng() * 1.5;
    const m = new THREE.Mesh(makeBigMushroomGeometry(2.2 + rng() * 3.2, capR), mushMat);
    m.position.set(x, heightAt(x, z) - 0.1, z);
    m.rotation.set((rng() - 0.5) * 0.2, rng() * 6, (rng() - 0.5) * 0.2);
    m.castShadow = true;
    m.receiveShadow = true;
    scene.add(m);
    const collider = { x, z, r: capR * 0.34 };
    colliders.push(collider);
    mushrooms.push({ x, z, mesh: m, collider, capR });
  }

  // 落ち葉
  const fallenMat = lowPolyMaterial({ side: THREE.DoubleSide });
  const fallenColors = [0xc98a3c, 0xb5652e, 0xd9a441, 0x9c6b3a];
  for (let i = 0; i < 12; i++) {
    const s = findSpot(rng, { margin: 2, minR: 7 });
    const geo = tint(makeLeafShapeGeometry(), fallenColors[i % fallenColors.length]);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, fallenMat);
    const sc2 = 3 + rng() * 2.5;
    m.scale.set(sc2, sc2 * 0.7, sc2);
    m.position.set(s.x, heightAt(s.x, s.z) + 0.06, s.z);
    m.rotation.set((rng() - 0.5) * 0.18, rng() * 6, (rng() - 0.5) * 0.18);
    m.receiveShadow = true;
    scene.add(m);
  }

  // 光の中をただよう花粉
  const pollenCount = 170;
  const pollenPos = new Float32Array(pollenCount * 3);
  const pollenSeed = [];
  for (let i = 0; i < pollenCount; i++) {
    pollenPos.set([(rng() - 0.5) * 50, 0.5 + rng() * 11, (rng() - 0.5) * 50], i * 3);
    pollenSeed.push(rng() * 100);
  }
  const pollenGeo = new THREE.BufferGeometry();
  pollenGeo.setAttribute('position', new THREE.BufferAttribute(pollenPos, 3));
  const pollen = new THREE.Points(pollenGeo, new THREE.PointsMaterial({
    map: makePollenTexture(), color: 0xfff6c8, size: 0.16, transparent: true, opacity: 0.75, depthWrite: false, sizeAttenuation: true,
  }));
  pollen.frustumCulled = false;
  scene.add(pollen);

  const focusSnap = new THREE.Vector3();

  return {
    colliders,
    heightAt,
    isFree,
    inPuddle,
    surfaceTop,
    floorAt,
    climbSpot,
    tooHighAhead,
    grassChunks,
    /** 水たまりの水に足がつかっているか（低い地面でも、水たまりの外なら水はない） */
    inWater: (x, z) => inPuddle(x, z, 4) && heightAt(x, z) < p.waterY - 0.05,
    findSpot,
    waterY: p.waterY,
    sun,
    hemi,
    sky,
    sunDir,
    mushrooms,
    tree: WORLD.tree,
    /** 円の当たり判定：めり込んでいたら外へ押し出す */
    resolve(pos, radius, minR = 0, footY = pos.y) {
      for (const c of colliders) {
        if (c.r < minR) continue; // 高く飛んでいるときは、小さな障害物の上を通りこせる
        const dx = pos.x - c.x;
        const dz = pos.z - c.z;
        const min = c.r + radius;
        const d2 = dx * dx + dz * dz;
        if (d2 < min * min && d2 > 1e-8) {
          const d = Math.sqrt(d2);
          if (c.top !== undefined) {
            // 乗れる物：足が頂上より上なら飛びこえられる。上面に乗っているときは、押し出さない
            if (footY >= c.top - 0.3) continue;
            if (d < c.r && footY >= surf(c, d) - 0.6) continue;
          }
          pos.x = c.x + (dx / d) * min;
          pos.z = c.z + (dz / d) * min;
        }
      }
      const r = Math.hypot(pos.x, pos.z);
      if (r > WORLD.radius) {
        pos.x *= WORLD.radius / r;
        pos.z *= WORLD.radius / r;
      }
    },
    setGrassShadows(on) {
      for (const c of grassChunks) if (c.inner) c.mesh.castShadow = on;
      clovers.castShadow = on;
    },
    update(dt, time, focus, camera, focusDist, heroRadius = 2.4) {
      foliageUniforms.uTime.value = time;
      foliageUniforms.uFocusDist.value = focusDist;
      foliageUniforms.uHero.value.set(focus.x, focus.z);
      foliageUniforms.uHeroR.value = damp(foliageUniforms.uHeroR.value, heroRadius, 5, dt);
      sky.position.copy(camera.position);
      // 遠い草のブロックは本数をへらす（近くはそのまま）。数フレームに1回だけ見なおす
      if ((lodTick++ & 7) === 0) {
        for (const c of grassChunks) {
          const d = Math.hypot(c.cx - focus.x, c.cz - focus.z);
          const k = d < 42 ? 1 : d < 80 ? 0.6 : 0.35;
          c.mesh.count = Math.max(1, Math.round(c.full * k));
        }
      }
      // 影は小人のまわりだけ計算する
      focusSnap.set(Math.round(focus.x / 2) * 2, 0, Math.round(focus.z / 2) * 2);
      sun.target.position.copy(focusSnap);
      sun.position.copy(focusSnap).addScaledVector(sunDir, 110);
      // 花粉は小人のまわり50四方をただよい続ける
      const arr = pollenGeo.attributes.position.array;
      for (let i = 0; i < pollenCount; i++) {
        const s = pollenSeed[i];
        let x = arr[i * 3] + Math.sin(time * 0.4 + s) * 0.25 * dt + 0.12 * dt;
        let y = arr[i * 3 + 1] + Math.sin(time * 0.7 + s * 1.7) * 0.2 * dt;
        let z = arr[i * 3 + 2] + Math.cos(time * 0.33 + s) * 0.25 * dt;
        if (x - focus.x > 25) x -= 50; else if (x - focus.x < -25) x += 50;
        if (z - focus.z > 25) z -= 50; else if (z - focus.z < -25) z += 50;
        arr[i * 3] = x;
        arr[i * 3 + 1] = clamp(y, 0.4, 12);
        arr[i * 3 + 2] = z;
      }
      pollenGeo.attributes.position.needsUpdate = true;
    },
  };
}
