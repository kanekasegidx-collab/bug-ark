// アリの見た目と動き（敵。歩く・かみつく）
// 体は「頭・胸・腹」の3つに分かれ、それぞれ別々に動く。触角は地面をたたいて、においをさぐる。
import * as THREE from 'three';
import { tint } from '../util.js';
import { bar, blob, makeBone, attachToBone, finishJoints, jointLeg, feeler, stepLeg, restLeg, gaitK, walkPhase } from './parts.js';

export const ANT_COLORS = { body: 0x1c1917, shine: 0x3a332e, jaw: 0x4a2a1a };

/**
 * アリの形を作る。色と大あごの大きさを変えると、ちがう種類のアリになる
 * （jaw＝大あごの長さの倍率、head＝頭の大きさの倍率）。
 */
export function createAntModel(_rng, look = {}) {
  const C = { ...ANT_COLORS, ...look.colors };
  const jaw = look.jaw || 1;
  const headK = look.head || 1;
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  // 胸（動かない中心）・腹・頭
  const core = makeBone(body, [0, 0, 0]);
  const waist = [0, 0.6, -0.3];
  const neck = [0, 0.62, 0.36];
  const gaster = makeBone(core, waist);
  const head = makeBone(core, neck);
  attachToBone(body, core, blob(0.22, 0.22, 0.4, 0, 0.58, -0.02, C.body, C.shine));
  attachToBone(body, core, blob(0.1, 0.13, 0.1, 0, 0.6, -0.34, C.body, C.shine, 0)); // 腹との間の、小さなこぶ
  attachToBone(body, gaster, blob(0.4, 0.36, 0.52, 0, 0.62, -0.8, C.body, C.shine));
  attachToBone(body, head, blob(0.3 * headK, 0.27 * headK, 0.3 * headK, 0, 0.66, 0.58, look.paleHead || C.body, look.paleHead ? 0xf0dcb0 : C.shine));
  for (const s of [1, -1]) attachToBone(body, head, blob(0.07, 0.08, 0.07, s * 0.24 * headK, 0.74, 0.66, 0x0a0908, 0x0a0908, 0));
  // 運んでいる葉のかけら（ハキリアリ）。頭の上に立てて持つ。持っていないときは、小さくして見えなくする
  let leaf = null;
  if (look.carry) {
    leaf = makeBone(head, [0, 0.9 - neck[1], 0.75 - neck[2]]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.9, 0.75, 0.02, 2.5, 1.25, 0, 2.2, -0.25, 0, 0.9, 0.75, 0, 2.2, -0.25, -0.02, 1.0, 0.1], 3));
    attachToBone(body, leaf, tint(g, 0x3f9a3c, 0x7fcf5a));
  }

  // 大あご（左右に開いて、かみつく）
  const jaws = [];
  for (const s of [1, -1]) {
    const base = [s * 0.12, 0.58, 0.8];
    const b = makeBone(head, [base[0] - neck[0], base[1] - neck[1], base[2] - neck[2]]);
    attachToBone(body, b, bar(base, [s * 0.05, 0.5, 0.8 + 0.32 * jaw], 0.05 * Math.sqrt(jaw), C.jaw, C.jaw));
    jaws.push({ bone: b, side: s });
  }
  // 触角（ひじのように折れ曲がる）
  const feelers = [];
  for (const s of [1, -1]) {
    const f = feeler(body, head, [s * 0.14, 0.82, 0.72], [s * 0.34, 1.08, 0.98], [s * 0.42, 0.86, 1.36], 0.028, C.body, { origin: neck });
    feelers.push({ ...f, side: s });
  }

  // 脚（左右3本ずつ。付け根・ひざ・足首で曲がる）
  const legs = [];
  [0.25, 0, -0.25].forEach((z, i) => {
    for (const s of [1, -1]) {
      const root = [s * 0.15, 0.5, z];
      const knee = [root[0] + s * 0.5, 0.78, z + (i - 1) * -0.18];
      const foot = [root[0] + s * 0.82, 0.1, z + (i - 1) * -0.4];
      const tarsus = [foot[0] + s * 0.2, 0, foot[2] + (i - 1) * -0.08];
      const leg = jointLeg(body, root, knee, foot, { thick: 0.05, colors: [C.body, C.body], tarsus, parentBone: core });
      // となり合う脚が交互に動く（3本ずつの組で歩く、昆虫の歩き方）
      legs.push({ leg, side: s, phase: (i % 2 === 0) === s > 0 ? 0 : Math.PI });
    }
  });
  finishJoints(body);

  const GAIT = { swing: 0.5, lift: 0.5, flex: 0.8, duty: 0.6 };
  const K = gaitK(GAIT.swing, legs[0].leg.reach, GAIT.duty);

  function pose(a) {
    const { time = 0, moving, attack = 0, asleep, look: lookAt = 0, carry = false } = a;
    if (leaf) {
      leaf.scale.setScalar(carry ? 1 : 0.001);
      leaf.rotation.z = Math.sin(time * 6) * 0.06; // 歩くと、葉がゆれる
    }
    const ph = walkPhase(a, K, 22);
    for (const l of legs) {
      if (moving && !asleep) stepLeg(l.leg, l.side, ph + l.phase, GAIT);
      else restLeg(l.leg);
    }
    // 歩くと、体が小さく左右にふれる
    body.rotation.y = moving ? Math.sin(ph) * 0.05 : 0;
    body.position.z = attack * 0.45; // かみつくときは、前に飛び出す
    body.position.y = asleep ? -0.18 : moving ? Math.abs(Math.sin(ph)) * 0.015 : 0;
    body.rotation.x = attack * 0.2;
    // 頭：近くの相手を見る。かみつくときは突き出す
    head.rotation.y = asleep ? 0 : lookAt * 0.6;
    head.rotation.x = asleep ? 0.3 : -attack * 0.25 + Math.sin(time * 5.3) * 0.03;
    for (const j of jaws) j.bone.rotation.y = j.side * (0.12 + attack * 0.75 + (moving ? 0 : Math.max(0, Math.sin(time * 2.1)) * 0.12));
    // 触角：せわしなく上下して、地面をたたく
    for (const f of feelers) {
      const t = time * (moving ? 15 : 7) + f.side * 1.3;
      f.a.rotation.x = asleep ? 0.5 : Math.sin(t) * 0.22;
      f.a.rotation.y = asleep ? 0 : f.side * Math.sin(t * 0.37) * 0.25;
      f.b.rotation.x = asleep ? 0.4 : 0.15 + Math.sin(t * 1.3 + 1) * 0.3;
    }
    // 腹：歩きに合わせてゆれ、かみつくときは前へ曲げる
    gaster.rotation.x = asleep ? -0.12 : Math.sin(time * 3) * 0.03 + (moving ? Math.sin(ph * 2) * 0.03 : 0) - attack * 0.35; // マイナスが「下・前へ曲げる」向き
    gaster.rotation.y = moving ? -Math.sin(ph) * 0.08 : 0;
  }

  pose({ time: 0, moving: false });
  return { group, pose };
}
