// カマキリの見た目と動き（敵。ゆらゆら歩く・カマをふり下ろす・短く飛ぶ）
// 風にゆれる葉のまねをして体を前後にゆらし、三角の頭だけを回して相手を目で追う。
// カマは「付け根・太もも・すね」の3つの関節で、ふだんは胸の前にたたみ、打つときに一気にのばす。
import * as THREE from 'three';
import { bar, blob, makeBone, attachToBone, finishJoints, jointLeg, feeler, stepLeg, restLeg, gaitK, walkPhase } from './parts.js';

const GREEN = 0x5c9a34;
const LIGHT = 0x9ccb58;
const DARK = 0x3a6422;
const wingMat = new THREE.MeshLambertMaterial({ color: 0xe8f0c8, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });

export function createMantisModel() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  // 中心（脚のつく胸）・おなか・長い前胸・頭
  const core = makeBone(body, [0, 0, 0]);
  const waist = [0, 1.6, -0.1];
  const abdomen = makeBone(core, waist);
  attachToBone(body, abdomen, blob(0.5, 0.45, 1.7, 0, 1.55, -1.3, GREEN, LIGHT));
  attachToBone(body, abdomen, blob(0.42, 0.2, 1.6, 0, 1.92, -1.35, DARK, 0x7a9a3a)); // たたんだ羽
  attachToBone(body, core, blob(0.34, 0.34, 0.5, 0, 1.6, 0.0, GREEN, LIGHT));
  const chestBase = [0, 1.6, 0.1];
  const chest = makeBone(core, chestBase);
  attachToBone(body, chest, bar([0, 1.6, 0.1], [0, 3.05, 1.25], 0.2, GREEN, LIGHT)); // 長い胸（ななめに立ち上がる）
  const neck = [0, 3.05, 1.25];
  const head = makeBone(chest, [neck[0] - chestBase[0], neck[1] - chestBase[1], neck[2] - chestBase[2]]);
  attachToBone(body, head, blob(0.5, 0.3, 0.32, 0, 3.28, 1.42, GREEN, LIGHT, 0)); // 三角の頭
  for (const s of [1, -1]) attachToBone(body, head, blob(0.15, 0.17, 0.15, s * 0.4, 3.36, 1.5, 0x20301a)); // 大きな目
  const feelers = [];
  for (const s of [1, -1]) {
    const f = feeler(body, head, [s * 0.12, 3.5, 1.45], [s * 0.34, 3.95, 1.5], [s * 0.6, 4.3, 1.2], 0.03, DARK, { origin: neck });
    feelers.push({ ...f, side: s });
  }

  // カマ（前脚）
  const arms = [];
  for (const s of [1, -1]) {
    const S = [s * 0.32, 2.75, 1.0]; // 肩
    const C = [s * 0.42, 2.15, 1.7]; // 付け根の節の先
    const F = [s * 0.46, 3.0, 2.1]; // 太ももの先（ひじ）
    const T = [s * 0.4, 2.3, 1.95]; // すねの先（つめ）
    const coxa = makeBone(chest, [S[0] - chestBase[0], S[1] - chestBase[1], S[2] - chestBase[2]]);
    const femur = makeBone(coxa, [C[0] - S[0], C[1] - S[1], C[2] - S[2]]);
    const tibia = makeBone(femur, [F[0] - C[0], F[1] - C[1], F[2] - C[2]]);
    attachToBone(body, coxa, bar(S, C, 0.12, GREEN, LIGHT));
    attachToBone(body, femur, bar(C, F, 0.17, LIGHT, GREEN));
    // 太もものトゲ
    for (const k of [0.3, 0.55, 0.8]) {
      const p = [C[0] + (F[0] - C[0]) * k, C[1] + (F[1] - C[1]) * k, C[2] + (F[2] - C[2]) * k];
      attachToBone(body, femur, bar(p, [p[0], p[1] - 0.05, p[2] - 0.26], 0.04, DARK, DARK));
    }
    attachToBone(body, tibia, bar(F, T, 0.09, LIGHT, DARK));
    attachToBone(body, tibia, bar(T, [T[0], T[1] - 0.25, T[2] - 0.12], 0.04, DARK, DARK)); // 先のつめ
    arms.push({ coxa, femur, tibia, side: s });
  }

  // 歩くための4本の脚（細くて長い）
  const legs = [];
  for (const s of [1, -1]) {
    [[0.0, 0.7], [-0.9, -1.3]].forEach(([z, fz], i) => {
      const root = [s * 0.3, 1.55, z];
      const knee = [s * 1.2, 2.1, z + fz * 0.5];
      const foot = [s * 1.7, 0.16, z + fz];
      const tarsus = [s * 2.05, 0, z + fz * 1.15];
      const leg = jointLeg(body, root, knee, foot, { thick: 0.07, colors: [GREEN, DARK], tarsus, parentBone: core });
      legs.push({ leg, side: s, phase: (i % 2 === 0) === s > 0 ? 0 : Math.PI });
    });
  }
  finishJoints(body);

  // うすい羽（飛ぶときだけ見える）。長い前羽の下から広がる
  const wings = [];
  for (const s of [1, -1]) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, s * 2.6, 0.2, -0.6, s * 2.0, 0.1, -2.8, 0, 0, 0, s * 2.0, 0.1, -2.8, s * 0.3, 0, -2.5], 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, wingMat);
    m.position.set(s * 0.25, 1.95, -0.6);
    m.visible = false;
    body.add(m);
    wings.push({ mesh: m, side: s });
  }

  const GAIT = { swing: 0.3, lift: 0.35, flex: 0.6, duty: 0.7 };
  const K = gaitK(GAIT.swing, legs[0].leg.reach, GAIT.duty);

  function pose(a) {
    const { time = 0, moving, attack = 0, asleep, fly = 0, look: lookAt = 0 } = a;
    const ph = walkPhase(a, K, 6);
    // 葉のまね：体を前後にゆっくりゆらす（歩くときは大きく）
    const rock = asleep ? 0 : Math.sin(time * 1.7) * (moving ? 0.09 : 0.05) * (1 - fly);
    body.rotation.z = Math.sin(time * 1.1) * 0.03 * (asleep ? 0 : 1) + (moving ? Math.sin(ph) * 0.03 : 0);
    body.rotation.x = (asleep ? 0.35 : attack * 0.2) - fly * 0.3;
    body.position.y = (asleep ? -0.6 : 0) + fly * Math.sin(time * 6) * 0.12;
    body.position.z = rock * 1.2 + attack * 0.25;
    chest.rotation.x = rock + (asleep ? 0.5 : 0) + attack * 0.25 + fly * 0.45; // 飛ぶときは体をのばす
    // 頭だけを回して、相手を目で追う
    head.rotation.y = asleep ? 0 : lookAt * 0.9;
    head.rotation.z = asleep ? 0 : Math.sin(time * 0.9) * 0.08 + lookAt * 0.15;
    head.rotation.x = asleep ? 0.4 : -rock * 0.6;
    for (const f of feelers) {
      f.a.rotation.x = Math.sin(time * 2.3 + f.side) * 0.12 - fly * 0.6;
      f.b.rotation.x = Math.sin(time * 3.1 + f.side * 2) * 0.18;
    }
    // カマ：ふだんはたたんでかまえ、打つときは一気に前へのばす
    for (const arm of arms) {
      const idle = Math.sin(time * 1.3 + arm.side) * 0.04;
      arm.coxa.rotation.x = (asleep ? 0.5 : idle) - attack * 0.85 - fly * 0.2;
      arm.femur.rotation.x = (asleep ? -0.3 : 0) + attack * 1.05;
      arm.tibia.rotation.x = (asleep ? 0.2 : 0) - attack * 1.5 + idle;
      arm.coxa.rotation.z = arm.side * attack * 0.12;
    }
    abdomen.rotation.x = (asleep ? 0.05 : Math.sin(time * 2.4) * 0.02 - rock * 0.5) + fly * 0.25;
    abdomen.rotation.y = moving ? -Math.sin(ph) * 0.04 : 0;
    // 歩くときの脚は関節ごとに、ゆっくり慎重に。飛ぶときは後ろへたたむ
    for (const l of legs) {
      l.leg.base.x = -0.5 * fly;
      if (moving && fly < 0.3 && !asleep) {
        stepLeg(l.leg, l.side, ph + l.phase, GAIT);
        l.leg.hip.rotation.x = 0;
      } else restLeg(l.leg, 0.2, l.side * fly * 0.5);
    }
    for (const w of wings) {
      w.mesh.visible = fly > 0.08;
      w.mesh.rotation.z = w.side * (0.15 + Math.sin(time * 38) * 0.55) * fly;
    }
  }

  pose({ time: 0, moving: false });
  return { group, pose };
}
