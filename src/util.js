// 共通の小道具（乱数・補間・ノイズ・ジオメトリの色付け）
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** 種（seed）を決めると毎回同じ並びになる乱数。マップを毎回同じ形にするために使う。 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
/** フレームレートに左右されない「じわっと近づく」補間 */
export const damp = (cur, target, rate, dt) => lerp(cur, target, 1 - Math.exp(-rate * dt));

/** 角度を最短方向で補間する */
export function angleDamp(cur, target, rate, dt) {
  let d = (target - cur) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return cur + d * (1 - Math.exp(-rate * dt));
}

function hash2(ix, iz) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** なめらかな2Dノイズ（0〜1）。草むらの濃淡や地面の色むらに使う。 */
export function noise2(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

const _c1 = new THREE.Color();
const _c2 = new THREE.Color();

/**
 * ジオメトリに頂点カラーを付ける。画像を使わず、色はすべてここで塗る。
 * hexTop を渡すと、下から上へのグラデーションになる。
 */
export function tint(geo, hex, hexTop) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  _c1.set(hex);
  if (hexTop === undefined) {
    for (let i = 0; i < pos.count; i++) {
      colors[i * 3] = _c1.r;
      colors[i * 3 + 1] = _c1.g;
      colors[i * 3 + 2] = _c1.b;
    }
  } else {
    _c2.set(hexTop);
    g.computeBoundingBox();
    const y0 = g.boundingBox.min.y;
    const h = Math.max(1e-6, g.boundingBox.max.y - y0);
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getY(i) - y0) / h;
      colors[i * 3] = lerp(_c1.r, _c2.r, t);
      colors[i * 3 + 1] = lerp(_c1.g, _c2.g, t);
      colors[i * 3 + 2] = lerp(_c1.b, _c2.b, t);
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.deleteAttribute('uv');
  // 法線は必ず作り直す（どの部品も「位置・法線・色」の3点セットにそろえ、まとめられるようにする）
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  return g;
}

/** 色付け済みのジオメトリを1つにまとめる（描画を軽くするため） */
export function mergeTinted(list) {
  const merged = mergeGeometries(list, false);
  merged.computeVertexNormals();
  return merged;
}

/** ローポリ用の標準マテリアル（頂点カラー＋面ごとの陰影） */
export function lowPolyMaterial(opts = {}) {
  return new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...opts });
}
