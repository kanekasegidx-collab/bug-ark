// カブトムシの見た目と動き（歩く・怒る・眠る・羽を開いて飛ぶ）
// 重い体を左右にゆらしながら、のしのし歩く。頭ごとツノをふり上げて、相手を投げとばす。
import * as THREE from 'three';
import { tint, lowPolyMaterial } from '../util.js';
import { bar, makeBone, attachToBone, finishJoints, jointLeg, feeler, stepLeg, restLeg, gaitK, walkPhase } from './parts.js';

const BODY_Y = 0.75; // 立っているときの、おなかの高さ
const SHELLS = [
  [0x4a2412, 0x7d3f1c],
  [0x3d1f12, 0x6a3418],
  [0x54290f, 0x8a4a22],
];
const DARK = 0x21160f;

const shellMat = lowPolyMaterial({ side: THREE.DoubleSide });
const wingMat = new THREE.MeshLambertMaterial({ color: 0xfff0c8, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });

export function createBeetleModel(rng) {
  const group = new THREE.Group();
  const body = new THREE.Group(); // 体全体（眠る・怒る・飛ぶときに傾ける）
  group.add(body);
  const [shellLow, shellHigh] = SHELLS[Math.floor(rng() * SHELLS.length)];
  const add = (bone, geo) => attachToBone(body, bone, geo, shellMat);

  // 胴体（羽の下）・胸は、動かない中心
  const core = makeBone(body, [0, 0, 0]);
  const coreGeo = new THREE.SphereGeometry(1, 8, 5);
  coreGeo.scale(1.28, 0.55, 1.72);
  coreGeo.translate(0, BODY_Y + 0.35, -1.15);
  const thorax = new THREE.SphereGeometry(1, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2);
  thorax.scale(1.2, 0.85, 0.95);
  thorax.translate(0, BODY_Y + 0.3, 1.5);
  const chest = new THREE.SphereGeometry(1, 8, 4);
  chest.scale(1.12, 0.42, 0.9);
  chest.translate(0, BODY_Y + 0.3, 1.5);
  add(core, tint(coreGeo, DARK, 0x3a2416));
  add(core, tint(thorax, shellLow, shellHigh));
  add(core, tint(chest, DARK));
  add(core, bar([0, 1.82, 1.85], [0, 2.55, 2.7], 0.13, shellLow, DARK)); // 胸の短いツノ

  // 頭（長いツノ・目・触角つき）。首を軸にして、ツノをふり上げる
  const neck = [0, BODY_Y + 0.4, 2.15];
  const head = makeBone(core, neck);
  const headGeo = new THREE.IcosahedronGeometry(0.5, 1);
  headGeo.scale(1, 0.7, 1);
  headGeo.translate(0, BODY_Y + 0.42, 2.5);
  add(head, tint(headGeo, DARK, 0x3a2416));
  add(head, bar([0, 1.15, 2.75], [0, 2.4, 4.05], 0.2, DARK, 0x4a2a16)); // 頭の長いツノ（先が二股）
  add(head, bar([0, 2.36, 4.0], [0.58, 3.0, 4.42], 0.13, 0x4a2a16, 0x6b3a1c));
  add(head, bar([0, 2.36, 4.0], [-0.58, 3.0, 4.42], 0.13, 0x4a2a16, 0x6b3a1c));
  for (const s of [1, -1]) {
    const eye = new THREE.IcosahedronGeometry(0.11, 0);
    eye.translate(s * 0.4, BODY_Y + 0.5, 2.78);
    add(head, tint(eye, 0x0c0a08));
  }
  const feelers = [];
  for (const s of [1, -1]) {
    const f = feeler(body, head, [s * 0.32, BODY_Y + 0.38, 2.82], [s * 0.6, BODY_Y + 0.5, 3.05], [s * 0.78, BODY_Y + 0.42, 3.0], 0.05, 0x4a2a16, { origin: neck, material: shellMat });
    feelers.push({ ...f, side: s });
  }

  // かたい前羽（左右に開く）。前のふちを軸にして回す
  const hinge = [0, BODY_Y + 0.35, 0.62];
  const elytra = [];
  for (const s of [1, -1]) {
    const dome = new THREE.SphereGeometry(1, 5, 4, s > 0 ? Math.PI / 2 : -Math.PI / 2, Math.PI, 0, Math.PI / 2);
    dome.scale(1.42, 1.0, 1.85);
    dome.translate(0, hinge[1], hinge[2] - 1.85);
    const bone = makeBone(core, hinge);
    add(bone, tint(dome, shellLow, shellHigh));
    elytra.push({ bone, side: s });
  }

  // うすい後ろ羽（飛ぶときだけ見える）
  const wings = [];
  for (const s of [1, -1]) {
    const geo = new THREE.BufferGeometry();
    const p = [0, 0, 0, s * 3.5, 0.25, -1.1, s * 2.7, 0.1, -3.5, 0, 0, 0, s * 2.7, 0.1, -3.5, s * 0.5, 0, -3.1];
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, wingMat);
    m.position.set(s * 0.35, BODY_Y + 1.0, 0.35);
    m.visible = false;
    body.add(m);
    wings.push({ mesh: m, side: s });
  }

  // 脚（左右3本ずつ）。先に、木につかまるための「かぎ爪」がある
  const legs = [];
  const legPlan = [
    { z: 1.75, fwd: 0.55 },
    { z: 0.45, fwd: 0 },
    { z: -0.85, fwd: -0.65 },
  ];
  legPlan.forEach((lp, i) => {
    for (const s of [1, -1]) {
      const root = [s * 0.9, BODY_Y + 0.2, lp.z];
      const knee = [root[0] + s * 1.15, root[1] + 0.6, lp.z + lp.fwd];
      const foot = [root[0] + s * 1.6, 0.16, lp.z + lp.fwd * 1.6];
      const tarsus = [foot[0] + s * 0.42, 0, foot[2] + lp.fwd * 0.3];
      const leg = jointLeg(body, root, knee, foot, { thick: 0.13, colors: [DARK, 0x33231a], material: shellMat, tarsus, parentBone: core });
      // となり合う脚が交互に動くようにする（昆虫の歩き方）
      legs.push({ leg, side: s, phase: (i % 2 === 0) === s > 0 ? 0 : Math.PI });
    }
  });
  finishJoints(body);

  const GAIT = { swing: 0.32, lift: 0.42, flex: 0.75, duty: 0.68 };
  const K = gaitK(GAIT.swing, legs[2].leg.reach, GAIT.duty);
  let sleepK = 0;

  function pose(a) {
    const { time = 0, moving, asleep, fly = 0, charging, attack = 0, look: lookAt = 0 } = a;
    sleepK += ((asleep ? 1 : 0) - sleepK) * 0.12;
    const walk = moving && fly < 0.3 && !asleep;
    const ph = walkPhase(a, K, 11);
    for (const l of legs) {
      // 歩くときは関節ごとに曲げのばしし、飛ぶときはたたみ、眠るときは投げ出す
      l.leg.base.z = l.side * (fly * 0.6 + sleepK * 0.42);
      if (walk) stepLeg(l.leg, l.side, ph + l.phase, GAIT);
      else restLeg(l.leg, 0.2, l.side * fly * 0.9);
    }
    for (const e of elytra) e.bone.rotation.set(0.62 * fly, -e.side * 0.95 * fly, 0);
    for (const w of wings) {
      w.mesh.visible = fly > 0.08;
      w.mesh.rotation.z = w.side * (0.2 + Math.sin(time * 46) * 0.5) * fly;
    }
    const breathe = Math.sin(time * (asleep ? 1.4 : 2.2)) * 0.02;
    body.position.y = -0.52 * sleepK + breathe + (walk ? Math.abs(Math.sin(ph)) * 0.05 : 0) + fly * Math.sin(time * 5) * 0.1;
    // 怒ったときは頭を下げて、ツノを前に向ける。攻撃のときは、前に出ながらツノをつき上げる
    body.rotation.x = (charging ? 0.22 : 0) + fly * 0.1 - attack * 0.3;
    body.position.z = attack * 0.7;
    // 重い体を、歩きに合わせて左右にゆらす
    body.rotation.z = sleepK * 0.14 + (charging ? Math.sin(time * 30) * 0.02 : 0) + (walk ? Math.sin(ph) * 0.045 : 0);
    body.rotation.y = walk ? Math.sin(ph) * 0.035 : 0;
    // 頭：ツノをふり上げる。近くの相手のほうへ、少しだけ向く
    head.rotation.x = sleepK * 0.25 + (charging ? 0.12 : 0) - attack * 0.55 + Math.sin(time * 1.7) * 0.015;
    head.rotation.y = (1 - sleepK) * lookAt * 0.25;
    for (const f of feelers) {
      const t = time * (walk ? 9 : 4) + f.side;
      f.a.rotation.y = f.side * (Math.sin(t) * 0.25 - sleepK * 0.5);
      f.b.rotation.x = Math.sin(t * 1.4) * 0.3;
    }
  }

  pose({ time: 0, moving: false, asleep: false, fly: 0, charging: false });
  return { group, pose };
}
