// 虫の見た目を作るための、共通の部品（棒・だ円の玉）
import * as THREE from 'three';
import { tint, mergeTinted, lowPolyMaterial } from '../util.js';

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

/**
 * 関節のある脚。付け根（hip）とひざ（knee）で別々に曲がる。
 * root・knee・foot は、体の中での付け根・ひざ・足先の位置。
 * 戻り値の hip / knee を回すと、その関節から先が動く。
 */
export function jointLeg(parent, root, knee, foot, { thick = 0.06, colors = [0x333333, 0x222222], material = bugMat } = {}) {
  const r = new THREE.Vector3(...root);
  const k = new THREE.Vector3(...knee);
  const f = new THREE.Vector3(...foot);
  const hip = new THREE.Group();
  hip.position.copy(r);
  hip.userData.leg = true; // 遠くから見たときは、脚を描かないために目印をつける
  const kneeVec = k.clone().sub(r);
  const upperGeo = mergeTinted([bar([0, 0, 0], kneeVec.toArray(), thick, colors[0], colors[1])]);
  const upper = new THREE.Mesh(upperGeo, material);
  upper.castShadow = true;
  hip.add(upper);
  const kneeG = new THREE.Group();
  kneeG.position.copy(kneeVec);
  hip.add(kneeG);
  const lowerGeo = mergeTinted([bar([0, 0, 0], f.clone().sub(k).toArray(), thick * 0.7, colors[1], colors[1])]);
  const lower = new THREE.Mesh(lowerGeo, material);
  lower.castShadow = true;
  kneeG.add(lower);
  parent.add(hip);
  return { hip, knee: kneeG, base: { x: hip.rotation.x, y: hip.rotation.y, z: hip.rotation.z } };
}

/**
 * 歩くときの脚の動き。phase は歩きの周期（ラジアン）、side は左右（+1 / -1）。
 * 足をふりだすとき（cos>0）は、付け根を持ち上げ、ひざを曲げて、地面からはなす。
 * ついているとき（cos<0）は、ひざをのばして体を押しだす。
 */
export function stepLeg(leg, side, phase, { swing = 0.4, lift = 0.4, flex = 0.7 } = {}) {
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  const up = Math.max(0, c);
  leg.hip.rotation.y = leg.base.y + s * swing;
  leg.hip.rotation.z = leg.base.z + side * up * lift;
  leg.knee.rotation.z = side * up * flex - side * Math.max(0, -c) * flex * 0.25;
}

/** 脚をもとの形にもどす */
export function restLeg(leg, k = 0.25) {
  leg.hip.rotation.y += (leg.base.y - leg.hip.rotation.y) * k;
  leg.hip.rotation.z += (leg.base.z - leg.hip.rotation.z) * k;
  leg.knee.rotation.z += (0 - leg.knee.rotation.z) * k;
}
