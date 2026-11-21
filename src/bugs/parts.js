// 虫の見た目を作るための、共通の部品（棒・だ円の玉）
import { seg, ico } from './detail.js';
import * as THREE from 'three';
import { tint, mergeTinted, lowPolyMaterial } from '../util.js';

export const bugMat = lowPolyMaterial({ side: THREE.DoubleSide });
const UP = new THREE.Vector3(0, 1, 0);

/** 2点を結ぶ棒（脚や触角に使う）。色は a 側から b 側へ変わる */
export function bar(a, b, thick, colorA, colorB) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const g = new THREE.CylinderGeometry(thick * 0.75, thick, len, seg(5));
  g.translate(0, len / 2, 0);
  const geo = tint(g, colorA, colorB);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, vb.clone().sub(va).normalize()));
  geo.translate(va.x, va.y, va.z);
  return geo;
}

/** だ円の玉（胴体や頭に使う）。大きさ (sx, sy, sz)、中心 (x, y, z) */
export function blob(sx, sy, sz, x, y, z, colorLow, colorHigh, detail = 1) {
  const g = new THREE.IcosahedronGeometry(1, ico(detail));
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
 * 関節で動く部品を、虫1匹につき1回の描画にまとめる仕組み。
 * 「骨」（Bone）を回すと、その骨にくっつけた形が動く。脚を1本ずつ別の部品にすると
 * 描く回数がふえて重くなるので、同じ親（胴体）につく部品は、最後に finishJoints で1つにまとめる。
 */
export function makeBone(parent, pos) {
  const b = new THREE.Bone();
  b.position.set(pos[0], pos[1], pos[2]);
  parent.add(b);
  return b;
}

/** 骨に形をくっつける。形（geo）は「胴体から見た位置」で作っておく。owner は、まとめ先の親（胴体） */
export function attachToBone(owner, bone, geo, material = bugMat) {
  const batch = (owner.userData.jointBatch ||= { parts: [], bones: [], material });
  let idx = batch.bones.indexOf(bone);
  if (idx < 0) idx = batch.bones.push(bone) - 1;
  const n = geo.attributes.position.count;
  const si = new Uint16Array(n * 4);
  const sw = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) {
    si[k * 4] = idx;
    sw[k * 4] = 1;
  }
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  batch.parts.push(geo);
}

/** くっつけた形を1つにまとめて、骨と結びつける。脚などを作り終えたら、親ごとに1回よぶ */
export function finishJoints(owner) {
  const batch = owner.userData.jointBatch;
  if (!batch || !batch.parts.length) return null;
  delete owner.userData.jointBatch;
  const m = new THREE.SkinnedMesh(mergeTinted(batch.parts), batch.material);
  m.castShadow = true;
  owner.add(m);
  owner.updateMatrixWorld(true);
  m.bind(new THREE.Skeleton(batch.bones), m.matrixWorld);
  m.computeBoundingSphere();
  m.boundingSphere.radius *= 1.4; // 動いたぶんの余白
  return m;
}

/**
 * 関節のある脚。付け根（hip）・ひざ（knee）・足首（ankle。tarsus を渡したときだけ）で別々に曲がる。
 * root・knee・foot は、胴体の中での付け根・ひざ・足先の位置。tarsus は、足先からさらに先（地面につく「つま先」）。
 * parentBone を渡すと、その骨（胸など）について動く。作り終えたら finishJoints(owner) をよぶこと。
 */
export function jointLeg(owner, root, knee, foot, { thick = 0.06, colors = [0x333333, 0x222222], material = bugMat, tarsus = null, parentBone = null, origin = [0, 0, 0] } = {}) {
  const hip = makeBone(parentBone || owner, [root[0] - origin[0], root[1] - origin[1], root[2] - origin[2]]);
  hip.userData.joint = 'hip';
  const kneeB = makeBone(hip, [knee[0] - root[0], knee[1] - root[1], knee[2] - root[2]]);
  kneeB.userData.joint = 'knee';
  attachToBone(owner, hip, bar(root, knee, thick, colors[0], colors[1]), material);
  attachToBone(owner, kneeB, bar(knee, foot, thick * 0.7, colors[1], colors[1]), material);
  let ankle = null;
  if (tarsus) {
    ankle = makeBone(kneeB, [foot[0] - knee[0], foot[1] - knee[1], foot[2] - knee[2]]);
    ankle.userData.joint = 'ankle';
    attachToBone(owner, ankle, bar(foot, tarsus, thick * 0.5, colors[1], colors[1]), material);
  }
  // 付け根から足先までの、横向きの長さ（歩幅の計算に使う）
  const end = tarsus || foot;
  const reach = Math.hypot(end[0] - root[0], end[2] - root[2]);
  return { hip, knee: kneeB, ankle, reach, base: { x: 0, y: 0, z: 0 } };
}

const TAU = Math.PI * 2;
const smooth = (u) => u * u * (3 - 2 * u);

/**
 * 歩いた距離（gait）を、脚の周期（ラジアン）に直すための係数。
 * 足が地面についている間に体が進む距離＝歩幅 になるように決めるので、足がすべらない。
 */
export function gaitK(swing, reach, duty = 0.62) {
  return (TAU * duty) / Math.max(0.05, 2 * swing * reach);
}

/**
 * 歩くときの脚の動き。phase は歩きの周期（ラジアン）、side は左右（+1 / -1）。
 * 1周のうち duty の割合は足を地面につけて体を押しだし（一定の速さで後ろへ）、
 * 残りで足を持ち上げて、すばやく前へふりだす（本物の虫の歩き方）。
 */
export function stepLeg(leg, side, phase, { swing = 0.4, lift = 0.4, flex = 0.7, duty = 0.62 } = {}) {
  let p = (phase / TAU) % 1;
  if (p < 0) p += 1;
  let a;
  let up = 0;
  let push = 0;
  const air = 1 - duty;
  if (p < air) {
    const u = p / air;
    a = -swing + 2 * swing * smooth(u);
    up = Math.sin(Math.PI * u);
  } else {
    const u = (p - air) / duty;
    a = swing - 2 * swing * u;
    push = Math.sin(Math.PI * u);
  }
  leg.hip.rotation.y = leg.base.y - side * a;
  leg.hip.rotation.z = leg.base.z + side * up * lift;
  leg.knee.rotation.z = side * (up * flex - push * flex * 0.18);
  if (leg.ankle) leg.ankle.rotation.z = -side * (up * flex * 0.7 - push * 0.1);
}

/** 脚をもとの形（base と、ひざの角度 kneeRest）へ、じわっともどす */
export function restLeg(leg, k = 0.25, kneeRest = 0) {
  leg.hip.rotation.y += (leg.base.y - leg.hip.rotation.y) * k;
  leg.hip.rotation.z += (leg.base.z - leg.hip.rotation.z) * k;
  leg.hip.rotation.x += (leg.base.x - leg.hip.rotation.x) * k;
  leg.knee.rotation.z += (kneeRest - leg.knee.rotation.z) * k;
  if (leg.ankle) leg.ankle.rotation.z += (0 - leg.ankle.rotation.z) * k;
}

/**
 * 触角などの、2節の細いひげ。根元（a）と、まん中（b）で曲がる。
 * 戻り値の a / b を回して、ゆらしたり、地面をたたいたりさせる。
 */
export function feeler(owner, parentBone, base, mid, tip, thick, color, { origin = [0, 0, 0], material = bugMat } = {}) {
  const a = makeBone(parentBone || owner, [base[0] - origin[0], base[1] - origin[1], base[2] - origin[2]]);
  const b = makeBone(a, [mid[0] - base[0], mid[1] - base[1], mid[2] - base[2]]);
  attachToBone(owner, a, bar(base, mid, thick, color, color), material);
  attachToBone(owner, b, bar(mid, tip, thick * 0.8, color, color), material);
  return { a, b };
}

/** 歩きの周期を決める。歩いた距離（gait）が渡されていればそれを使い、なければ時間で代用する */
export function walkPhase(args, k, rate) {
  return args.gait != null ? args.gait * k : (args.time || 0) * rate;
}
