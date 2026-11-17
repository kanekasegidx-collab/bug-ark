// カブトムシの見た目と動き（歩く・怒る・眠る・羽を開いて飛ぶ）
import * as THREE from 'three';
import { tint, mergeTinted, lowPolyMaterial } from '../util.js';
import { jointLeg, stepLeg } from './parts.js';

const BODY_Y = 0.75; // 立っているときの、おなかの高さ
const SHELLS = [
  [0x4a2412, 0x7d3f1c],
  [0x3d1f12, 0x6a3418],
  [0x54290f, 0x8a4a22],
];
const DARK = 0x21160f;

const shellMat = lowPolyMaterial({ side: THREE.DoubleSide });
const wingMat = new THREE.MeshLambertMaterial({ color: 0xfff0c8, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
const UP = new THREE.Vector3(0, 1, 0);

/** 2点を結ぶ棒（脚やツノに使う） */
function bar(a, b, thick, colorA, colorB) {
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

export function createBeetleModel(rng) {
  const group = new THREE.Group();
  const body = new THREE.Group(); // 体全体（眠る・怒る・飛ぶときに傾ける）
  group.add(body);
  const [shellLow, shellHigh] = SHELLS[Math.floor(rng() * SHELLS.length)];
  const mesh = (geo) => {
    const m = new THREE.Mesh(geo, shellMat);
    m.castShadow = true;
    return m;
  };

  // 胴体（羽の下）・胸・頭・ツノは、動かないのでひとまとめにする
  const core = new THREE.SphereGeometry(1, 8, 5);
  core.scale(1.28, 0.55, 1.72);
  core.translate(0, BODY_Y + 0.35, -1.15);
  const thorax = new THREE.SphereGeometry(1, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2);
  thorax.scale(1.2, 0.85, 0.95);
  thorax.translate(0, BODY_Y + 0.3, 1.5);
  const chest = new THREE.SphereGeometry(1, 8, 4);
  chest.scale(1.12, 0.42, 0.9);
  chest.translate(0, BODY_Y + 0.3, 1.5);
  const head = new THREE.IcosahedronGeometry(0.5, 1);
  head.scale(1, 0.7, 1);
  head.translate(0, BODY_Y + 0.42, 2.5);
  const fixed = [
    tint(core, DARK, 0x3a2416),
    tint(thorax, shellLow, shellHigh),
    tint(chest, DARK),
    tint(head, DARK, 0x3a2416),
    // 頭の長いツノ（先が二股）
    bar([0, 1.15, 2.75], [0, 2.4, 4.05], 0.2, DARK, 0x4a2a16),
    bar([0, 2.36, 4.0], [0.58, 3.0, 4.42], 0.13, 0x4a2a16, 0x6b3a1c),
    bar([0, 2.36, 4.0], [-0.58, 3.0, 4.42], 0.13, 0x4a2a16, 0x6b3a1c),
    // 胸の短いツノ
    bar([0, 1.82, 1.85], [0, 2.55, 2.7], 0.13, shellLow, DARK),
  ];
  for (const s of [1, -1]) {
    const eye = new THREE.IcosahedronGeometry(0.11, 0);
    eye.translate(s * 0.4, BODY_Y + 0.5, 2.78);
    fixed.push(tint(eye, 0x0c0a08));
  }
  body.add(mesh(mergeTinted(fixed)));

  // かたい前羽（左右に開く）。前のふちを軸にして回す
  const hinge = { y: BODY_Y + 0.35, z: 0.62 };
  const elytra = [];
  for (const s of [1, -1]) {
    const dome = new THREE.SphereGeometry(1, 5, 4, s > 0 ? Math.PI / 2 : -Math.PI / 2, Math.PI, 0, Math.PI / 2);
    dome.scale(1.42, 1.0, 1.85);
    dome.translate(0, 0, -1.85);
    const m = mesh(tint(dome, shellLow, shellHigh));
    m.position.set(0, hinge.y, hinge.z);
    body.add(m);
    elytra.push({ mesh: m, side: s });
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

  // 脚（左右3本ずつ）。付け根を軸にして前後にふる
  const legs = [];
  const legPlan = [
    { z: 1.75, fwd: 0.55 },
    { z: 0.45, fwd: 0 },
    { z: -0.85, fwd: -0.65 },
  ];
  legPlan.forEach((lp, i) => {
    for (const s of [1, -1]) {
      const knee = [s * 1.15, 0.6, lp.fwd];
      const foot = [s * 1.7, -(BODY_Y + 0.2), lp.fwd * 1.7];
      const root = [s * 0.9, BODY_Y + 0.2, lp.z];
      const leg = jointLeg(body, root, [root[0] + knee[0], root[1] + knee[1], root[2] + knee[2]], [root[0] + foot[0], root[1] + foot[1], root[2] + foot[2]], { thick: 0.13, colors: [DARK, 0x33231a], material: shellMat });
      // となり合う脚が交互に動くようにする（昆虫の歩き方）
      legs.push({ leg, side: s, phase: (i % 2 === 0 ? 0 : Math.PI) + (s > 0 ? 0 : Math.PI) });
    }
  });

  let sleepK = 0;

  function pose({ time, moving, asleep, fly = 0, charging, attack = 0 }) {
    sleepK += ((asleep ? 1 : 0) - sleepK) * 0.12;
    const walk = moving && fly < 0.3;
    for (const l of legs) {
      // 歩くときは関節ごとに曲げのばしし、飛ぶときはたたみ、眠るときは投げ出す
      const base = l.side * (fly * 0.6 + sleepK * 0.42);
      if (walk) stepLeg(l.leg, l.side, time * 11 + l.phase, { swing: 0.34, lift: 0.45, flex: 0.8 });
      else {
        l.leg.hip.rotation.y *= 0.8;
        l.leg.knee.rotation.z *= 0.8;
        l.leg.hip.rotation.z = (l.leg.hip.rotation.z * 3 + base) / 4;
      }
      if (walk) l.leg.hip.rotation.z += base;
    }
    for (const e of elytra) {
      e.mesh.rotation.set(0.62 * fly, -e.side * 0.95 * fly, 0);
    }
    for (const w of wings) {
      w.mesh.visible = fly > 0.08;
      w.mesh.rotation.z = w.side * (0.2 + Math.sin(time * 46) * 0.5) * fly;
    }
    const breathe = Math.sin(time * (asleep ? 1.4 : 2.2)) * 0.02;
    body.position.y = -0.52 * sleepK + breathe + (walk ? Math.abs(Math.sin(time * 11)) * 0.05 : 0) + fly * Math.sin(time * 5) * 0.1;
    // 怒ったときは頭を下げて、ツノを前に向ける。攻撃のときは、前に出ながらツノをつき上げる
    body.rotation.x = (charging ? 0.22 : 0) + fly * 0.1 - attack * 0.5;
    body.position.z = attack * 0.7;
    body.rotation.z = sleepK * 0.14 + (charging ? Math.sin(time * 30) * 0.02 : 0);
  }

  pose({ time: 0, moving: false, asleep: false, fly: 0, charging: false });
  return { group, pose };
}
