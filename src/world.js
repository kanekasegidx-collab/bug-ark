// 公園の一角（地面・草むら・木・石・水たまり・空・光）を作る
// 小人の背丈は約1。草は3〜8あり、森のように見える縮尺にしている。
import * as THREE from 'three';
import { mulberry32, clamp, lerp, damp, smoothstep, noise2, tint, mergeTinted, lowPolyMaterial } from './util.js';

/** 小人がよじ登れる高さの上限（足元から、頂上までの高さ）。これより高い物は、飛べる虫に乗って上がる */
export const MAX_CLIMB = 3.2;

export const WORLD = {
  radius: 450, // 歩ける範囲（半径）。前は100だった（面積は約20倍）
  core: 100, // もとからある公園の中心部（半径）。ここの並びは、前の版から変えていない。その外側は、あとから足した「広がり」
  puddle: { x: 26, z: 16, r: 13, waterY: -0.45 },
  tree: { x: -40, z: -36, r: 15 },
  can: { x: 30, z: -38, r: 6, len: 19, angle: 0.5 },
};

/**
 * 別のステージ「南の箱」（南国の花だん）。博士の箱庭のひとつで、公園の箱とは土管でつながっている。
 * 同じ世界の、遠くはなれた場所（x=1200あたり）に作ってあり、土管に入ると行き来できる。
 * 赤っぽい土に、大きな葉の植物が生え、外国のアリ（ハキリアリ・グンタイアリ）がすんでいる。
 */
export const BIOME = { x: 1200, z: 0, r: 48, name: '南の箱（南国の花だん）' };
/** 外国のアリのすみか（ハキリアリの巣・グンタイアリのたまり場になっている倒れ木） */
export const BIOME_LAIRS = {
  leafcutter: { x: BIOME.x - 9, z: BIOME.z + 8 },
  armyant: { x: BIOME.x + 13, z: BIOME.z + 13 },
};
export const BIOME_POT = { x: BIOME.x + 10, z: BIOME.z - 9, r: 7 };
export const inBiome = (x, z, margin = 0) => Math.hypot(x - BIOME.x, z - BIOME.z) < BIOME.r + margin;

/** x が南の箱の側なら、南の箱を中心とする円を、そうでなければ公園の円を返す（歩ける範囲） */
export const stageAt = (x) => (x > 800 ? { id: 'tropic', cx: BIOME.x, cz: BIOME.z, R: BIOME.r + 8 } : { id: 'park', cx: 0, cz: 0, R: WORLD.radius });

/**
 * 土管の入口（ここに入ると、もう一方の箱へ行ける）。
 * mouth＝口の位置、face＝口が向いている向き（箱の中心のほう）。管の胴は口の後ろへ10のびる。
 * trigger＝入ったと判定する場所、arrive＝この入口から出てくる場所。
 */
function makeDoor(id, to, x, z, fx, fz) {
  return { id, to, x, z, fx, fz, trigger: { x: x - fx * 1.8, z: z - fz * 1.8, r: 2.2 }, arrive: { x: x + fx * 7, z: z + fz * 7 } };
}
export const DOORS = {
  park: makeDoor('park', 'tropic', 82, -8, -1, 0),
  tropic: makeDoor('tropic', 'park', BIOME.x - 40, BIOME.z + 8, 1, 0),
};
const nearDoor = (x, z, m = 8) => Object.values(DOORS).some((d) => Math.hypot(x - (d.x - d.fx * 5), z - (d.z - d.fz * 5)) < m + 5);

const SKY_TOP = 0x86c5ea;
const HAZE = 0xdcefd9; // 遠くのかすみ。霧と地平線の色をそろえる

/** 地面の高さ。見た目の地面も、キャラクターの足元も、この関数ひとつで決まる。 */
export function heightAt(x, z) {
  let h =
    Math.sin(x * 0.07) * 0.5 +
    Math.cos(z * 0.09) * 0.45 +
    Math.sin((x + z) * 0.045) * 0.6 +
    Math.sin(x * 0.21 + 1.3) * Math.cos(z * 0.19) * 0.16;
  // 公園の外へ広げた部分には、なだらかな丘をつける（中心部と南の箱は、前のまま平ら）
  const rr = Math.hypot(x, z);
  if (rr > 105 && x < 700) {
    h += smoothstep(105, 160, rr) * (Math.sin(x * 0.021 + 1) * Math.cos(z * 0.017) * 5 + Math.sin((x - z) * 0.013) * 4);
  }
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
    c.lerp(far, smoothstep(WORLD.radius - 4, WORLD.radius + 10, Math.hypot(cx, cz)));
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

/**
 * 公園の外側の地面（広げた部分）。内側の細かい地面（±180）の外を、あらい目で敷く。
 * 遠くは細かく作る必要がないので、1マス6にして、重くならないようにしている。
 */
function makeOuterTerrain() {
  const size = 1000;
  const cell = 6;
  const seg = size / cell;
  const hole = 177; // 内側の細かい地面（±180）と重なる中心のマスは作らない
  const half = size / 2;
  const grassA = new THREE.Color(0x6aa646);
  const grassB = new THREE.Color(0x8fc257);
  const dirt = new THREE.Color(0xa98a5a);
  const far = new THREE.Color(0x4f8a3c);
  const c = new THREE.Color();
  const verts = [];
  const cols = [];
  const H = (i, j) => {
    const x = -half + i * cell;
    const z = -half + j * cell;
    return [x, heightAt(x, z) - 0.12, z];
  };
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < seg; j++) {
      const mx = -half + (i + 0.5) * cell;
      const mz = -half + (j + 0.5) * cell;
      if (Math.abs(mx) < hole && Math.abs(mz) < hole) continue;
      if (Math.hypot(mx, mz) > WORLD.radius + 40) continue; // 遠い角は、下に敷いた平らな地面にまかせる
      const a = H(i, j);
      const b = H(i + 1, j);
      const d2 = H(i + 1, j + 1);
      const e = H(i, j + 1);
      // 四角を、2つの三角に分ける。三角ごとに1色で塗る（ローポリの見た目）
      for (const tri of [[a, e, b], [b, e, d2]]) {
        const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3;
        const cz = (tri[0][2] + tri[1][2] + tri[2][2]) / 3;
        const m = grassMask(cx, cz);
        c.copy(grassA).lerp(grassB, noise2(cx * 0.3, cz * 0.3));
        c.lerp(dirt, smoothstep(0.46, 0.34, m) * 0.85);
        c.lerp(far, smoothstep(WORLD.radius - 4, WORLD.radius + 10, Math.hypot(cx, cz)));
        c.multiplyScalar(0.93 + noise2(cx * 1.7 + 40, cz * 1.7) * 0.14);
        for (const v of tri) {
          verts.push(v[0], v[1], v[2]);
          cols.push(c.r, c.g, c.b);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cols), 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, lowPolyMaterial());
  mesh.receiveShadow = false;
  return mesh;
}

/** 南の箱の地面：赤っぽい土に、落ち葉のこげ茶がまだらにまざる */
function makeBiomeTerrain() {
  const size = 220;
  const seg = 80;
  let geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  geo = geo.toNonIndexed();
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const redSoil = new THREE.Color(0xa0603c);
  const paleSoil = new THREE.Color(0xb87a4c);
  const litter = new THREE.Color(0x5e4631);
  const edge = new THREE.Color(0x4a2c1c);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) {
    let cx = 0;
    let cz = 0;
    for (let k = 0; k < 3; k++) {
      const x = pos.getX(i + k) + BIOME.x;
      const z = pos.getZ(i + k) + BIOME.z;
      pos.setXYZ(i + k, x, heightAt(x, z), z);
      cx += x / 3;
      cz += z / 3;
    }
    c.copy(redSoil).lerp(paleSoil, noise2(cx * 0.3, cz * 0.3));
    c.lerp(litter, smoothstep(0.45, 0.7, noise2(cx * 0.22 + 5, cz * 0.22 + 9)) * 0.85);
    c.lerp(edge, smoothstep(BIOME.r + 4, BIOME.r + 22, Math.hypot(cx - BIOME.x, cz - BIOME.z)));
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

/** 土管（コンクリートの大きな排水管）。口のなかは暗く、奥はつきあたり。胴の部分は通りぬけできない */
function makePipe(door, colliders) {
  const group = new THREE.Group();
  const gy = heightAt(door.x, door.z);
  const R = 5;
  const len = 10;
  const body = new THREE.CylinderGeometry(R, R, len, 14, 1, true);
  body.rotateZ(Math.PI / 2);
  const mat = lowPolyMaterial({ side: THREE.DoubleSide });
  const parts = [tint(body, 0x8f9088, 0xc2c2b8)];
  const rim = new THREE.CylinderGeometry(R + 0.35, R + 0.35, 1.1, 14, 1, true);
  rim.rotateZ(Math.PI / 2);
  rim.translate(len / 2 - 0.4, 0, 0);
  parts.push(tint(rim, 0x6f7068, 0x9a9b92));
  const back = new THREE.CircleGeometry(R, 14);
  back.rotateY(-Math.PI / 2);
  back.translate(-len / 2, 0, 0);
  parts.push(tint(back, 0x14110f));
  const mesh = new THREE.Mesh(mergeTinted(parts), mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // 口が (fx, fz) の向きを向くように、まわす（もとの形は、口が +x 向き）
  mesh.rotation.y = Math.atan2(-door.fz, door.fx);
  mesh.position.set(door.x - door.fx * (len / 2 - 0.5), gy + R - 0.9, door.z - door.fz * (len / 2 - 0.5));
  group.add(mesh);
  // 胴は、口から少し奥にはいった所から通れなくする
  for (const k of [6.2, 9.4]) colliders.push({ x: door.x - door.fx * k, z: door.z - door.fz * k, r: 4.7 });
  return group;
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

// 公園のベンチ（巨大に見える）の場所と、4本の脚の位置（ベンチの中心から見た x, z）
const BENCH = { x: 15, z: -135, yaw: 0.12 };
const BENCH_LEGS = [[-70, -8], [70, -8], [-70, 22], [70, 22]];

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
  for (const [bx, bz] of BENCH_LEGS) {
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
  bench.position.set(BENCH.x, -2, BENCH.z);
  bench.rotation.y = BENCH.yaw;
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

/**
 * 南国の植物の葉（大きく、ふちに切れこみがある）。根元が原点、高さがほぼ1になる形で作る
 * （風でゆれる量は高さで決まるので、草と同じ決まりにしてある）。
 */
function makeTropicalLeafGeometry() {
  const pts = [];
  const col = [];
  const dark = new THREE.Color(0x1f6b3a);
  const light = new THREE.Color(0x58b560);
  const c = new THREE.Color();
  const push = (v, t) => {
    pts.push(...v);
    c.copy(dark).lerp(light, t);
    col.push(c.r, c.g, c.b);
  };
  // 茎（ななめ上へ）
  const stemTop = [0, 0.62, 0.3];
  for (const s of [1, -1]) {
    push([s * 0.012, 0, 0], 0);
    push([-s * 0.012, 0, 0], 0);
    push(stemTop, 0.2);
  }
  // 葉（茎の先から、外へたれ下がる。左右に3つずつの切れこみ）
  const ribs = 6;
  const point = (u, w) => {
    // u＝根元から先への位置(0〜1)、w＝横への広がり
    const z = stemTop[2] + u * 0.78;
    const y = stemTop[1] + Math.sin(u * 2.4) * 0.34 - u * u * 0.2;
    return [w, y - Math.abs(w) * 0.25, z];
  };
  for (let i = 0; i < ribs; i++) {
    const u0 = i / ribs;
    const u1 = (i + 0.72) / ribs; // 0.72 で止めると、次の区切りとの間が「切れこみ」になる
    const w0 = Math.sin(Math.PI * Math.min(1, u0 * 1.1 + 0.08)) * 0.44;
    const w1 = Math.sin(Math.PI * Math.min(1, u1 * 1.1 + 0.08)) * 0.44;
    for (const s of [1, -1]) {
      const a = point(u0, 0);
      const b = point(u0, s * w0);
      const d2 = point(u1, s * w1);
      const e = point(u1, 0);
      const quad = s > 0 ? [a, d2, b, a, e, d2] : [a, b, d2, a, d2, e];
      for (const v of quad) push(v, 0.3 + u0 * 0.7);
    }
    // 葉脈のつづき（切れこみの間をつなぐ細い帯）
    const m0 = point(u1, 0);
    const m1 = point((i + 1) / ribs, 0);
    push([0.02, m0[1], m0[2]], 0.5);
    push([-0.02, m0[1], m0[2]], 0.5);
    push(m1, 0.5);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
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
  /** 目印になる場所（画面に名前と距離を出す）。stage＝どの箱にあるか、h＝ピンの高さ */
  const places = [
    { label: '大きな木', x: WORLD.tree.x, z: WORLD.tree.z, h: 14, stage: 'park' },
    { label: '水たまり', x: WORLD.puddle.x, z: WORLD.puddle.z, h: 6, stage: 'park' },
    { label: '土管（南の箱へ）', x: DOORS.park.x, z: DOORS.park.z, h: 8, stage: 'park' },
  ];
  // 円がふえたので、場所ごとに引き出せるようにする（遠くの円は調べない）。円を足す・外すと、自動で作りなおす
  const COL_CELL = 32;
  const COL_MARGIN = 6; // 円のまわりに、これだけ余白をもたせて登録する（体の大きな虫や、置く物の余裕ぶん）
  const NO_COLLIDERS = [];
  let colGrid = new Map();
  let colDirty = true;
  const colKey = (i, j) => (i + 512) * 2048 + (j + 512);
  const rebuildColGrid = () => {
    colGrid = new Map();
    for (const c of colliders) {
      const m = c.r + COL_MARGIN;
      const i0 = Math.floor((c.x - m) / COL_CELL);
      const i1 = Math.floor((c.x + m) / COL_CELL);
      const j0 = Math.floor((c.z - m) / COL_CELL);
      const j1 = Math.floor((c.z + m) / COL_CELL);
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const k = colKey(i, j);
          let cell = colGrid.get(k);
          if (!cell) colGrid.set(k, (cell = []));
          cell.push(c);
        }
      }
    }
    colDirty = false;
  };
  /** (x,z) のまわりにある円だけを返す */
  const near = (x, z) => {
    if (colDirty) rebuildColGrid();
    return colGrid.get(colKey(Math.floor(x / COL_CELL), Math.floor(z / COL_CELL))) || NO_COLLIDERS;
  };
  for (const fn of ['push', 'splice', 'pop', 'shift', 'unshift']) {
    const orig = colliders[fn].bind(colliders);
    colliders[fn] = (...a) => { colDirty = true; return orig(...a); };
  }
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
  scene.add(makeOuterTerrain());
  scene.add(makeBiomeTerrain());
  // 南の箱のまわりにも、赤茶色の平らな地面を敷いておく
  const farRed = new THREE.Mesh(new THREE.CircleGeometry(300, 24).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x4a2c1c }));
  farRed.position.set(BIOME.x, -2.5, BIOME.z);
  scene.add(farRed);
  // 高く飛んだときに地面の端が見えないよう、遠くまで続く平らな地面を下に敷いておく
  const farGround = new THREE.Mesh(new THREE.CircleGeometry(900, 28).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x4f8a3c }));
  farGround.position.y = -2.6;
  scene.add(farGround);
  scene.add(makeWater());

  const tree = makeTree(rng);
  scene.add(tree.mesh);
  colliders.push(...tree.colliders);
  scene.add(makeCanopyAndFarTrees(rng));
  // 遠くの木の幹と公園のベンチの脚にも、当たり判定をつける（広げたので、歩いて近づけるようになった）
  for (const [x, z] of [[110, 70], [-80, 120]]) colliders.push({ x, z, r: 14 });
  for (const [lx, lz] of BENCH_LEGS) {
    const c = Math.cos(BENCH.yaw);
    const sn = Math.sin(BENCH.yaw);
    colliders.push({ x: BENCH.x + lx * c + lz * sn, z: BENCH.z - lx * sn + lz * c, r: 4.8 });
  }

  const can = makeCan();
  scene.add(can.mesh);
  colliders.push(...can.colliders);
  scene.add(makePipe(DOORS.park, colliders)); // 公園の箱の東のはしにある土管（南の箱への入口）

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
    if (nearDoor(x, z, 6)) continue;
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
    for (const c of near(x, z)) {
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
    for (const c of near(pos.x, pos.z)) {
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
    for (const c of near(pos.x, pos.z)) {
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
    const st = stageAt(x);
    if (Math.hypot(x - st.cx, z - st.cz) > st.R - 1) return false;
    for (const c of near(x, z)) if (Math.hypot(x - c.x, z - c.z) < c.r + margin) return false;
    return true;
  };
  /** 条件に合う空き地をランダムに1つ探す */
  const findSpot = (r, { margin = 1, minR = 0, maxR = WORLD.core - 4, avoidPuddle = true, test = null } = {}) => {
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
    const d = Math.sqrt(rng()) * (WORLD.core + 20);
    const cx = Math.cos(a) * d;
    const cz = Math.sin(a) * d;
    const isOuter = d > WORLD.core;
    if (!isOuter) {
      if (grassMask(cx, cz) < 0.42) continue;
      if (d < 5.5 || inPuddle(cx, cz, 1.5)) continue;
      let blocked = false;
      for (const c of near(cx, cz)) if (Math.hypot(cx - c.x, cz - c.z) < c.r + 0.6) { blocked = true; break; }
      if (blocked) continue;
    }
    const n = 5 + Math.floor(rng() * 5);
    const col = greens[Math.floor(rng() * greens.length)];
    for (let k = 0; k < n; k++) {
      const ba = rng() * Math.PI * 2;
      const bd = rng() * (isOuter ? 1.6 : 0.95);
      const blade = {
        x: cx + Math.cos(ba) * bd,
        z: cz + Math.sin(ba) * bd,
        rot: rng() * Math.PI * 2,
        w: 0.34 + rng() * 0.36,
        h: isOuter ? 8 + rng() * 6 : 2.8 + rng() * 5,
        col,
        tone: 0.85 + rng() * 0.3,
      };
      // 土管のまわりには、草を生やさない（乱数は同じ回数だけ使い、ほかの場所の並びを変えない）
      if (nearDoor(blade.x, blade.z, 2)) continue;
      (isOuter ? outer : inner).push(blade);
    }
  }
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const grassShuffle = mulberry32(31337);
  // 草は、地面を四角いブロックに区切って、ブロックごとの塊にする。
  // 画面に入っていないブロックは描かれず、遠いブロックは草の本数をへらす（風でゆれる見た目はそのまま）。
  let lodTick = 0;
  let drawScale = 1; // 描く距離の倍率（重い端末では小さくする。1が標準）
  const decor = []; // 遠くで描かなくてよい、ちらばった飾り（タンポポなど）{ mesh, x, z }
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
  // （前は、ここに外周の壁になる背の高い草を置いていた。いまは外側にも歩けるので、いちばん外のふち（半径450）に置く）
  void outer;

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

  // ---- 広がり：公園の外側（半径 core〜radius）----
  // もとからある中心部の並び（乱数の順番・当たり判定）を変えないよう、別の乱数で、最後に足す。
  {
    const wr = mulberry32(6150);
    const WILD_MIN = WORLD.core;
    const WILD_MAX = WORLD.radius - 12;
    const ringPoint = (r, minR, maxR) => {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(lerp(minR * minR, maxR * maxR, r()));
      return { x: Math.cos(a) * d, z: Math.sin(a) * d, d };
    };

    // 大きな木（目印になる）。幹と、上にのびる葉のかたまり。まわりの木と離して、ばらばらに立てる
    const bigTreeSpots = [];
    const trunkGeo2 = tint(new THREE.CylinderGeometry(1, 1.25, 150, 12, 1, true), 0x5f4630, 0x7c5f42);
    const canopyGeo2 = tint(new THREE.IcosahedronGeometry(1, 1), 0x2f6b3a, 0x5b9a4a);
    const treeMat2 = lowPolyMaterial();
    for (let i = 0, n = 0; i < 400 && n < 12; i++) {
      const q = ringPoint(wr, 150, 400);
      if (bigTreeSpots.some((o) => Math.hypot(o.x - q.x, o.z - q.z) < 110)) continue;
      const r = 8 + wr() * 5;
      bigTreeSpots.push({ x: q.x, z: q.z, r });
      places.push({ label: '巨大な木', x: q.x, z: q.z, h: 40, stage: 'park' });
      n++;
      const trunk = new THREE.Mesh(trunkGeo2, treeMat2);
      trunk.scale.set(r, 1, r);
      trunk.position.set(q.x, heightAt(q.x, q.z) + 70, q.z);
      trunk.castShadow = true;
      scene.add(trunk);
      const canopy = new THREE.Mesh(canopyGeo2, treeMat2);
      canopy.scale.set(r * 5.5, r * 3.2, r * 5.5);
      canopy.position.set(q.x, heightAt(q.x, q.z) + 150, q.z);
      canopy.rotation.y = wr() * 6;
      scene.add(canopy);
      colliders.push({ x: q.x, z: q.z, r: r * 1.1 });
      for (let k = 0; k < 5; k++) { // 根もとの根っこ
        const ra = wr() * Math.PI * 2;
        colliders.push({ x: q.x + Math.cos(ra) * (r + 2), z: q.z + Math.sin(ra) * (r + 2), r: 2 });
      }
    }

    // 石：くぼみのない大きな外側の地面に、たくさん（1つの描画でまとめて出す）
    const WILD_ROCKS = 340;
    const wRockMesh = new THREE.InstancedMesh(rockGeo, rockMat, WILD_ROCKS);
    const tmp = new THREE.Mesh(rockGeo, rockMat);
    let rockN = 0;
    for (let i = 0; i < 2500 && rockN < WILD_ROCKS; i++) {
      const q = ringPoint(wr, WILD_MIN + 4, WILD_MAX);
      const sz = 1.1 + wr() * wr() * 2.3; // 登れる高さにおさまる大きさ
      const sy = sz * (0.55 + wr() * 0.2);
      const sx = sz * (0.85 + wr() * 0.25);
      const ry = wr() * Math.PI * 2;
      if (!isFree(q.x, q.z, sz * 0.9 + 1.5)) continue;
      if (inPuddle(q.x, q.z, 6)) continue;
      const base = heightAt(q.x, q.z);
      tmp.position.set(q.x, base + sz * 0.22, q.z);
      tmp.scale.set(sz, sy, sx);
      tmp.rotation.set(0, ry, 0);
      tmp.updateMatrixWorld(true);
      wRockMesh.setMatrixAt(rockN, tmp.matrixWorld);
      const topY = new THREE.Box3().setFromObject(tmp).max.y;
      colliders.push({ x: q.x, z: q.z, r: sz * 0.9, base, top: Math.max(base + 0.4, topY - 0.12), pow: 2.5, climbable: true });
      rockN++;
    }
    wRockMesh.count = rockN;
    wRockMesh.instanceMatrix.needsUpdate = true;
    wRockMesh.castShadow = true;
    wRockMesh.receiveShadow = true;
    wRockMesh.computeBoundingSphere();
    scene.add(wRockMesh);

    // 大きなキノコ（殴って素材を集められる）。ぽつぽつと、2〜3本ずつ
    for (let g = 0; g < 14; g++) {
      const q = ringPoint(wr, WILD_MIN + 10, WILD_MAX - 20);
      for (let k = 0; k < 3; k++) {
        const x = q.x + (wr() - 0.5) * 12;
        const z = q.z + (wr() - 0.5) * 12;
        if (!isFree(x, z, 1.2) || inPuddle(x, z, 3)) continue;
        const capR = 1.3 + wr() * 1.5;
        const m = new THREE.Mesh(makeBigMushroomGeometry(2.2 + wr() * 3.2, capR), mushMat);
        m.position.set(x, heightAt(x, z) - 0.1, z);
        m.rotation.set((wr() - 0.5) * 0.2, wr() * 6, (wr() - 0.5) * 0.2);
        m.castShadow = true;
        m.receiveShadow = true;
        scene.add(m);
        const collider = { x, z, r: capR * 0.34 };
        colliders.push(collider);
        mushrooms.push({ x, z, mesh: m, collider, capR });
      }
    }

    // クローバーとタンポポ
    const wClover = 90 * 6;
    const wCloverMesh = new THREE.InstancedMesh(makeCloverGeometry(), cloverMat, wClover);
    let cc = { x: 0, z: 0 };
    for (let i = 0; i < wClover; i++) {
      if (i % 6 === 0) cc = findSpot(wr, { margin: 1.5, minR: WILD_MIN, maxR: WILD_MAX });
      const a = wr() * Math.PI * 2;
      const d = wr() * 2.6;
      const x = cc.x + Math.cos(a) * d;
      const z = cc.z + Math.sin(a) * d;
      const sc2 = 1.3 + wr() * 1.5;
      dummy.position.set(x, heightAt(x, z) - 0.03, z);
      dummy.rotation.set((wr() - 0.5) * 0.25, wr() * Math.PI * 2, (wr() - 0.5) * 0.25);
      dummy.scale.set(sc2, sc2, sc2);
      dummy.updateMatrix();
      wCloverMesh.setMatrixAt(i, dummy.matrix);
    }
    wCloverMesh.frustumCulled = false;
    scene.add(wCloverMesh);
    for (let i = 0; i < 60; i++) {
      const sp = findSpot(wr, { margin: 2.5, minR: WILD_MIN, maxR: WILD_MAX });
      const m = new THREE.Mesh(makeDandelionGeometry(8.5 + wr() * 5), flowerMat);
      m.position.set(sp.x, heightAt(sp.x, sp.z) - 0.05, sp.z);
      m.rotation.set((wr() - 0.5) * 0.14, wr() * 6, (wr() - 0.5) * 0.14);
      m.castShadow = true;
      scene.add(m);
      decor.push({ mesh: m, x: sp.x, z: sp.z });
      colliders.push({ x: sp.x, z: sp.z, r: 0.25 });
    }

    // 草：外側にも広げる（中心部より、まばらに。遠くは描かない）
    const wild = [];
    const wall = [];
    for (let i = 0; i < 38000; i++) {
      const q = ringPoint(wr, WILD_MIN, WORLD.radius + 18);
      const isWall = q.d > WORLD.radius - 6;
      const n = 5 + Math.floor(wr() * 5);
      const col = greens[Math.floor(wr() * greens.length)];
      if (!isWall) {
        if (grassMask(q.x, q.z) < 0.42 || inPuddle(q.x, q.z, 1.5)) continue;
        let blocked = false;
        for (const c of near(q.x, q.z)) if (Math.hypot(q.x - c.x, q.z - c.z) < c.r + 0.6) { blocked = true; break; }
        if (blocked) continue;
      }
      for (let k = 0; k < n; k++) {
        const ba = wr() * Math.PI * 2;
        const bd = wr() * (isWall ? 1.6 : 0.95);
        const blade = {
          x: q.x + Math.cos(ba) * bd,
          z: q.z + Math.sin(ba) * bd,
          rot: wr() * Math.PI * 2,
          w: 0.34 + wr() * 0.36,
          h: isWall ? 8 + wr() * 6 : 2.8 + wr() * 5,
          col,
          tone: 0.85 + wr() * 0.3,
        };
        (isWall ? wall : wild).push(blade);
      }
    }
    buildGrass(wild);
    buildGrass(wall);

    // 目印：石の輪（大きな石が円をえがいて立っている）。遠くからも見えて、集合場所になる
    {
      const lr = mulberry32(7001);
      const stoneGeo = tint(new THREE.DodecahedronGeometry(1, 0), 0x6f6b64, 0x9a958b);
      const stoneMat = lowPolyMaterial();
      const altarGeo = tint(new THREE.CylinderGeometry(1, 1.1, 1, 9), 0x7d786f, 0xa8a398);
      const circles = [];
      for (let i = 0, n = 0; i < 300 && n < 3; i++) {
        const a = lr() * Math.PI * 2;
        const d = 140 + lr() * 240;
        const cx = Math.cos(a) * d;
        const cz = Math.sin(a) * d;
        if (circles.some((c) => Math.hypot(c.x - cx, c.z - cz) < 150)) continue;
        if (bigTreeSpots.some((o) => Math.hypot(o.x - cx, o.z - cz) < 40)) continue;
        if (nearDoor(cx, cz, 30)) continue;
        circles.push({ x: cx, z: cz });
        n++;
        const cy = heightAt(cx, cz);
        const ring = 9;
        for (let k = 0; k < ring; k++) {
          const ang = (k / ring) * Math.PI * 2 + lr() * 0.12;
          const sx = cx + Math.cos(ang) * 11;
          const sz = cz + Math.sin(ang) * 11;
          const h = 5 + lr() * 3;
          const m = new THREE.Mesh(stoneGeo, stoneMat);
          m.scale.set(2 + lr(), h, 2 + lr());
          m.position.set(sx, heightAt(sx, sz) + h * 0.7, sz);
          m.rotation.set((lr() - 0.5) * 0.2, lr() * 6, (lr() - 0.5) * 0.2);
          m.castShadow = true;
          m.receiveShadow = true;
          scene.add(m);
          colliders.push({ x: sx, z: sz, r: 2.4 });
        }
        const altar = new THREE.Mesh(altarGeo, stoneMat);
        altar.scale.set(3.2, 1.6, 3.2);
        altar.position.set(cx, cy + 0.6, cz);
        altar.receiveShadow = true;
        scene.add(altar);
        colliders.push({ x: cx, z: cz, r: 3.4 });
        places.push({ label: '石の輪', x: cx, z: cz, h: 12, stage: 'park' });
      }
    }
  }

  const focusSnap = new THREE.Vector3();

  // ---- 南国の花だん（バイオーム）----
  // もとからある物の並び（乱数の順番・当たり判定）を変えないよう、いちばん最後に、別の乱数で作る。
  // 虫を置いたあとで呼ぶ（src/bugs/index.js）ので、もとからいる虫の場所も変わらない。
  /** 南国の花だんの中の、空いている場所を1つ探す */
  const biomeSpot = (r, margin = 1, test = null) => {
    for (let i = 0; i < 300; i++) {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * (BIOME.r - 2.5);
      const x = BIOME.x + Math.cos(a) * d;
      const z = BIOME.z + Math.sin(a) * d;
      if (!isFree(x, z, margin)) continue;
      if (test && !test(x, z)) continue;
      return { x, z };
    }
    return { x: BIOME.x, z: BIOME.z };
  };
  let biomeBuilt = false;
  const biome = { plants: [], cutSpots: [], sign: null, garden: null };
  const buildBiome = () => {
    if (biomeBuilt) return biome;
    biomeBuilt = true;
    const br = mulberry32(8128);
    const mat = lowPolyMaterial({ side: THREE.DoubleSide });
    const parts = []; // 動かない物は、ひとまとめにして描く
    const place = (geo, x, y, z, ry = 0) => {
      geo.rotateY(ry);
      geo.translate(x, y, z);
      parts.push(geo);
    };

    // 素焼きの大きな植木鉢（小人から見ると塔のよう）と、その札
    const pot = BIOME_POT;
    const potY = heightAt(pot.x, pot.z);
    const potGeo = new THREE.CylinderGeometry(8.2, 6.2, 13, 12, 1, true);
    place(tint(potGeo, 0x9c4f2e, 0xc9703f), pot.x, potY + 6.3, pot.z);
    const rim = new THREE.CylinderGeometry(8.9, 8.9, 1.4, 12, 1, true);
    place(tint(rim, 0xb5623c, 0xd9834f), pot.x, potY + 13, pot.z);
    const potSoil = new THREE.CylinderGeometry(8.0, 8.0, 0.3, 12);
    place(tint(potSoil, 0x3a2a1e), pot.x, potY + 12.6, pot.z);
    colliders.push({ x: pot.x, z: pot.z, r: pot.r + 0.4 });
    // 鉢から生える、空をおおう大きな葉
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + br() * 0.5;
      const leaf = makeLeafShapeGeometry();
      leaf.scale(7 + br() * 3, 6, 15 + br() * 5);
      leaf.translate(0, 0, 14);
      leaf.rotateX(-0.75 - br() * 0.35);
      place(tint(leaf, 0x1f6b3a, 0x4fae5c), pot.x, potY + 13, pot.z, a);
    }
    // 札（外国の土のことが書いてある）
    const sign = { x: pot.x - 9.5, z: pot.z + 4.5 };
    const signY = heightAt(sign.x, sign.z);
    const stake = new THREE.BoxGeometry(0.5, 7, 0.16);
    place(tint(stake, 0xd9d2bd, 0xf3eedd), sign.x, signY + 3.2, sign.z, 0.5);
    const board = new THREE.BoxGeometry(4.4, 2.8, 0.18);
    place(tint(board, 0xe9e2cc, 0xfbf7e8), sign.x, signY + 6.6, sign.z, 0.5);
    colliders.push({ x: sign.x, z: sign.z, r: 0.6 });
    biome.sign = sign;

    // 大きな切れこみのある葉の植物（風でゆれる）
    const leafGeo = makeTropicalLeafGeometry();
    const leafMat = patchFoliage(lowPolyMaterial({ side: THREE.DoubleSide }), { wind: true, hero: false });
    const leaves = [];
    const avoid = [pot, BIOME_LAIRS.leafcutter, BIOME_LAIRS.armyant, sign, { x: DOORS.tropic.x - 4, z: DOORS.tropic.z, r: 8 }];
    for (let i = 0, made = 0; i < 600 && made < 40; i++) {
      const a = br() * Math.PI * 2;
      const d = Math.sqrt(br()) * (BIOME.r - 2);
      const x = BIOME.x + Math.cos(a) * d;
      const z = BIOME.z + Math.sin(a) * d;
      if (avoid.some((o) => Math.hypot(x - o.x, z - o.z) < (o.r || 5) + 4.5)) continue;
      if (biome.plants.some((o) => Math.hypot(x - o.x, z - o.z) < 6)) continue;
      if (!isFree(x, z, 1.2)) continue;
      const n = 4 + Math.floor(br() * 3);
      const size = 5 + br() * 4.5;
      for (let k = 0; k < n; k++) leaves.push({ x, z, rot: (k / n) * Math.PI * 2 + br() * 0.6, s: size * (0.7 + br() * 0.5), tilt: (br() - 0.5) * 0.2, tone: 0.8 + br() * 0.35 });
      colliders.push({ x, z, r: 0.55 });
      biome.plants.push({ x, z, size });
      made++;
    }
    // 南の箱のふちを取りかこむ、背の高い葉のかべ（箱のはてを、ジャングルのように見せる）
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2 + br() * 0.1;
      const d = BIOME.r + 8 + br() * 3;
      const x = BIOME.x + Math.cos(a) * d;
      const z = BIOME.z + Math.sin(a) * d;
      const size = 10 + br() * 4;
      if (Math.hypot(x - DOORS.tropic.x, z - DOORS.tropic.z) < 13) continue;
      for (let k = 0; k < 4; k++) leaves.push({ x, z, rot: a + (k - 1.5) * 0.7 + br() * 0.3, s: size * (0.8 + br() * 0.4), tilt: (br() - 0.5) * 0.2, tone: 0.7 + br() * 0.3 });
    }
    scene.add(makePipe(DOORS.tropic, colliders)); // 公園の箱へもどる土管
    places.push({ label: '土管（公園へ）', x: DOORS.tropic.x, z: DOORS.tropic.z, h: 8, stage: 'tropic' });
    const leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, leaves.length);
    leaves.forEach((l, i) => {
      dummy.position.set(l.x, heightAt(l.x, l.z) - 0.05, l.z);
      dummy.rotation.set(l.tilt, l.rot, 0);
      dummy.scale.set(l.s, l.s, l.s);
      dummy.updateMatrix();
      leafMesh.setMatrixAt(i, dummy.matrix);
      leafMesh.setColorAt(i, tmpColor.setScalar(l.tone));
    });
    leafMesh.instanceMatrix.needsUpdate = true;
    leafMesh.instanceColor.needsUpdate = true;
    leafMesh.castShadow = true;
    leafMesh.computeBoundingSphere();
    leafMesh.boundingSphere.radius += 6;
    scene.add(leafMesh);
    // ハキリアリが葉を切りに通う植物（巣に近いもの3つ）
    const nest = BIOME_LAIRS.leafcutter;
    biome.cutSpots = [...biome.plants].sort((p1, p2) => Math.hypot(p1.x - nest.x, p1.z - nest.z) - Math.hypot(p2.x - nest.x, p2.z - nest.z)).slice(0, 3);

    // 赤い花（南国の花）
    for (let i = 0; i < 34; i++) {
      const s = biomeSpot(br, 1.5, (x, z) => !avoid.some((o) => Math.hypot(x - o.x, z - o.z) < (o.r || 4) + 3));
      const h = 4 + br() * 3.5;
      const y = heightAt(s.x, s.z);
      const stem = new THREE.CylinderGeometry(0.1, 0.16, h, 5);
      place(tint(stem, 0x2f7a3c, 0x4f9a4a), s.x, y + h / 2, s.z);
      for (let k = 0; k < 5; k++) {
        const petal = new THREE.ConeGeometry(0.42, 1.5, 4);
        petal.rotateZ((k % 2 ? 1 : -1) * 1.0);
        petal.translate((k % 2 ? 1 : -1) * 0.6, 0, 0);
        place(tint(petal, k % 2 ? 0xd9342b : 0xe8622a, 0xf2b53a), s.x, y + h - k * 0.62, s.z, br() * 0.6);
      }
    }

    // 落ちた果物（かじられたマンゴー）
    for (let i = 0; i < 5; i++) {
      const s = biomeSpot(br, 4, (x, z) => inBiome(x, z, -6) && !avoid.some((o) => Math.hypot(x - o.x, z - o.z) < (o.r || 4) + 6));
      const r = 2.4 + br() * 0.9;
      const fruit = new THREE.IcosahedronGeometry(r, 1);
      fruit.scale(1.25, 0.8, 1);
      place(tint(fruit, 0xd9772a, 0xf2c14a), s.x, heightAt(s.x, s.z) + r * 0.45, s.z, br() * 6);
      colliders.push({ x: s.x, z: s.z, r: r * 1.05 });
    }

    // ハキリアリの巣（穴がいくつもある大きな土の山）。中でキノコを育てている
    const ny = heightAt(nest.x, nest.z);
    const mound = new THREE.ConeGeometry(5.2, 2.4, 10);
    place(tint(mound, 0x7a4a30, 0xa86a44), nest.x, ny + 1.0, nest.z);
    for (const [ox, oz] of [[0, 0], [2.4, 1.2], [-1.8, 2.0]]) {
      const hole = new THREE.CylinderGeometry(0.7, 0.7, 0.3, 7);
      place(tint(hole, 0x21160f), nest.x + ox, ny + 2.1 - Math.hypot(ox, oz) * 0.42, nest.z + oz);
    }
    // 巣のわきに生える、白いキノコ畑（ハキリアリが葉で育てる）
    const garden = { x: nest.x - 4.6, z: nest.z - 3.4 };
    const gy = heightAt(garden.x, garden.z);
    for (let k = 0; k < 9; k++) {
      const a = br() * Math.PI * 2;
      const d = br() * 1.7;
      const h = 0.5 + br() * 0.8;
      const stemG = new THREE.CylinderGeometry(0.1, 0.13, h, 5);
      place(tint(stemG, 0xe9e2d0), garden.x + Math.cos(a) * d, gy + h / 2, garden.z + Math.sin(a) * d);
      const cap = new THREE.SphereGeometry(0.3 + br() * 0.16, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2);
      place(tint(cap, 0xf3efe2, 0xffffff), garden.x + Math.cos(a) * d, gy + h, garden.z + Math.sin(a) * d);
    }
    biome.garden = garden;

    // グンタイアリのたまり場（倒れた木の枝）
    const camp = BIOME_LAIRS.armyant;
    const cy = heightAt(camp.x, camp.z);
    const log = new THREE.CylinderGeometry(2.3, 2.7, 16, 8);
    log.rotateZ(Math.PI / 2);
    place(tint(log, 0x4a3524, 0x6e5238), camp.x + 5, cy + 1.9, camp.z + 3.2, 0.35);
    for (let k = -3; k <= 3; k++) colliders.push({ x: camp.x + 5 + Math.cos(0.35) * k * 2.3, z: camp.z + 3.2 - Math.sin(0.35) * k * 2.3, r: 2.3 });

    const fixed = new THREE.Mesh(mergeTinted(parts), mat);
    fixed.castShadow = true;
    fixed.receiveShadow = true;
    scene.add(fixed);
    return biome;
  };

  return {
    colliders,
    heightAt,
    isFree,
    inPuddle,
    surfaceTop,
    floorAt,
    climbSpot,
    tooHighAhead,
    buildBiome,
    biome,
    biomeSpot,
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
    doors: DOORS,
    places,
    /** 円の当たり判定：めり込んでいたら外へ押し出す */
    resolve(pos, radius, minR = 0, footY = pos.y) {
      for (const c of near(pos.x, pos.z)) {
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
      const st = stageAt(pos.x);
      const rx = pos.x - st.cx;
      const rz = pos.z - st.cz;
      const r = Math.hypot(rx, rz);
      if (r > st.R) {
        pos.x = st.cx + (rx * st.R) / r;
        pos.z = st.cz + (rz * st.R) / r;
      }
    },
    get drawScale() {
      return drawScale;
    },
    /** 描く距離の倍率を変える（草・飾り・虫・素材を、どこまで描くか） */
    setDrawScale(k) {
      drawScale = k;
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
        for (const o of decor) o.mesh.visible = Math.hypot(o.x - focus.x, o.z - focus.z) < 215 * drawScale;
        for (const c of grassChunks) {
          const d = Math.hypot(c.cx - focus.x, c.cz - focus.z);
          const k = d < 42 ? 1 : d < 80 ? 0.6 : 0.35;
          c.mesh.count = d > 215 * drawScale ? 0 : Math.max(1, Math.round(c.full * k)); // 霧でかすむほど遠い草は描かない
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
