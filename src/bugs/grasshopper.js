// バッタの見た目と動き（歩く・はねる・大ジャンプ）
// 大きな後ろ脚は、ふだん「Z」の形にたたんでいて、とぶときに一気にのばす。おなかは息をするようにふくらむ。
import * as THREE from 'three';
import { bar, blob, makeBone, attachToBone, finishJoints, jointLeg, feeler, stepLeg, restLeg, gaitK, walkPhase } from './parts.js';

const GREEN = 0x6aa83a;
const LIGHT = 0xa6d45e;
const DARK = 0x3d6a26;

export function createGrasshopperModel() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const core = makeBone(body, [0, 0, 0]);
  // 胸（くらのような形の背中つき）と、たたんだ羽
  attachToBone(body, core, blob(0.44, 0.44, 0.75, 0, 0.97, 0.5, GREEN, LIGHT));
  attachToBone(body, core, blob(0.46, 0.3, 0.5, 0, 1.2, 0.75, DARK, GREEN, 0));
  attachToBone(body, core, blob(0.3, 0.14, 1.25, 0, 1.36, -0.55, DARK, 0x7a8f3a));
  // おなか（息をするように動く）
  const waist = [0, 0.95, 0.0];
  const abdomen = makeBone(core, waist);
  attachToBone(body, abdomen, blob(0.38, 0.38, 1.05, 0, 0.93, -0.75, GREEN, LIGHT));
  // 頭・目・口・長い触角
  const neck = [0, 1.05, 1.1];
  const head = makeBone(core, neck);
  attachToBone(body, head, blob(0.4, 0.46, 0.42, 0, 1.08, 1.4, GREEN, LIGHT));
  attachToBone(body, head, blob(0.16, 0.14, 0.14, 0, 0.72, 1.56, DARK, GREEN, 0)); // 口
  for (const s of [1, -1]) attachToBone(body, head, blob(0.1, 0.13, 0.1, s * 0.3, 1.22, 1.58, 0x1a1a14));
  const feelers = [];
  for (const s of [1, -1]) {
    const f = feeler(body, head, [s * 0.14, 1.4, 1.6], [s * 0.28, 1.72, 2.05], [s * 0.42, 1.95, 2.5], 0.035, DARK, { origin: neck });
    feelers.push({ ...f, side: s });
  }

  // 前の脚・まん中の脚（歩くのに使う）
  const walkers = [];
  for (const s of [1, -1]) {
    [1.0, 0.35].forEach((z, i) => {
      const leg = jointLeg(body, [s * 0.3, 0.8, z], [s * 0.75, 0.62, z + 0.15], [s * 0.82, 0.1, z + 0.28], {
        thick: 0.06,
        colors: [GREEN, DARK],
        tarsus: [s * 1.0, 0, z + 0.36],
        parentBone: core,
      });
      walkers.push({ leg, side: s, phase: (i % 2 === 0) === s > 0 ? 0 : Math.PI });
    });
  }

  // 大きな後ろ脚（太もも・すね・足先）。付け根とひざを軸にして、のばしたり曲げたりする
  const hind = [];
  for (const s of [1, -1]) {
    const P = [s * 0.42, 0.9, -0.3];
    const Kn = [P[0] + s * 0.25, P[1] + 1.05, P[2] - 1.0];
    const A = [Kn[0] + s * 0.05, 0.12, Kn[2] - 0.25];
    const T = [A[0] + s * 0.08, 0, A[2] + 0.4];
    const femur = makeBone(core, P);
    const tibia = makeBone(femur, [Kn[0] - P[0], Kn[1] - P[1], Kn[2] - P[2]]);
    const foot = makeBone(tibia, [A[0] - Kn[0], A[1] - Kn[1], A[2] - Kn[2]]);
    attachToBone(body, femur, bar(P, Kn, 0.17, GREEN, LIGHT));
    attachToBone(body, tibia, bar(Kn, A, 0.06, DARK, DARK));
    attachToBone(body, foot, bar(A, T, 0.045, DARK, DARK));
    hind.push({ femur, tibia, foot, side: s });
  }
  finishJoints(body);

  const GAIT = { swing: 0.36, lift: 0.5, flex: 0.8, duty: 0.6 };
  const K = gaitK(GAIT.swing, walkers[0].leg.reach, GAIT.duty);

  function pose(a) {
    const { time = 0, moving, fly = 0, asleep, look: lookAt = 0, eating } = a;
    const ph = walkPhase(a, K, 9);
    const walk = moving && fly < 0.2 && !asleep;
    const stretch = fly; // 空中では後ろ脚をのばす
    for (const h of hind) {
      // 歩くときは、後ろ脚も小さく交互にけり出す
      const kick = walk ? Math.sin(ph + (h.side > 0 ? 0 : Math.PI)) * 0.14 : 0;
      h.femur.rotation.x = -stretch * 0.9 + kick + (asleep ? 0.12 : 0);
      h.tibia.rotation.x = stretch * 0.8 - kick * 0.8;
      h.foot.rotation.x = -stretch * 0.5;
    }
    for (const w of walkers) {
      w.leg.base.x = fly > 0.2 ? -0.6 * fly : 0; // 空中では前脚を後ろへそろえる
      if (walk) {
        stepLeg(w.leg, w.side, ph + w.phase, GAIT);
        w.leg.hip.rotation.x = 0;
      } else restLeg(w.leg);
    }
    const hop = walk ? Math.abs(Math.sin(ph)) * 0.12 : 0;
    body.position.y = hop + Math.sin(time * 2.4) * 0.015 - (asleep ? 0.2 : 0);
    body.rotation.x = -fly * 0.25 + (walk ? Math.sin(ph * 2) * 0.02 : 0);
    body.rotation.z = walk ? Math.sin(ph) * 0.025 : 0;
    // おなか：息をするように、ふくらんだりちぢんだりする
    const breath = 1 + Math.sin(time * (asleep ? 2 : 4.5)) * 0.035;
    abdomen.scale.set(breath, breath, 1);
    abdomen.rotation.x = fly * 0.12 + (walk ? Math.sin(ph * 2) * 0.03 : 0);
    head.rotation.y = asleep ? 0 : lookAt * 0.35;
    head.rotation.x = (asleep ? 0.25 : 0) + (eating ? 0.25 + Math.sin(time * 18) * 0.08 : 0);
    // 長い触角を、ゆっくり大きくふる
    for (const f of feelers) {
      const t = time * 2.2 + f.side * 1.7;
      f.a.rotation.x = (asleep ? 0.5 : Math.sin(t) * 0.2) - fly * 0.7;
      f.a.rotation.y = f.side * Math.sin(t * 0.6) * 0.3;
      f.b.rotation.x = Math.sin(t * 1.5) * 0.2 - fly * 0.3;
    }
  }

  pose({ time: 0, moving: false, fly: 0 });
  return { group, pose };
}
