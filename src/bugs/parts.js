// 虫の見た目を作るための、共通の部品（棒・だ円の玉）
import * as THREE from 'three';
import { tint, lowPolyMaterial } from '../util.js';

export const bugMat = lowPolyMaterial({ side: THREE.DoubleSide });
const UP = new THREE.Vector3(0, 1, 0);

/** 2点を結ぶ棒（脚や触角に使う）。色は a 側から b 側へ変わる */
export function bar(a, b, thick, colorA, colorB) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const g = new THREE.CylinderGeometry(thick * 0.75, thick, len, 5);
  g.translate(0, len / 2, 0);
  const geo = tint(g, colorA, colorB);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, vb.clone().sub(va).normalize()));
  geo.translate(va.x, va.y, va.z);
  return geo;
}

/** だ円の玉（胴体や頭に使う）。大きさ (sx, sy, sz)、中心 (x, y, z) */
export function blob(sx, sy, sz, x, y, z, colorLow, colorHigh, detail = 1) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return tint(g, colorLow, colorHigh);
}

export function mesh(geo, material = bugMat) {
  const m = new THREE.Mesh(geo, material);
  m.castShadow = true;
  return m;
}
