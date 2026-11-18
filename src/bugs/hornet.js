// スズメバチの見た目と動き（敵。空を飛び、飛んでいる小人をおそう）
// 脚をだらりと下げて飛び、おなかを息のたびに動かす。刺すときは、おなかを前へ大きく曲げて針を出す。
import * as THREE from 'three';
import { bar, blob, makeBone, attachToBone, finishJoints, jointLeg, feeler } from './parts.js';

const wingMat = new THREE.MeshLambertMaterial({ color: 0xf0e2b8, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
const YELLOW = 0xe8a820;
const ORANGE = 0xd9801c;
const BLACK = 0x221a14;

export function createHornetModel() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = 0.5;
  group.add(body);

  const core = makeBone(body, [0, 0, 0]);
  attachToBone(body, core, blob(0.44, 0.42, 0.5, 0, 0.7, 0.15, BLACK, 0x4a3a2a)); // 胸
  // しまもようの腹（黄色と黒を交互に）。細い腰を軸にして曲がる
  const waist = [0, 0.62, -0.22];
  const abdomen = makeBone(core, waist);
  attachToBone(body, abdomen, blob(0.5, 0.48, 0.5, 0, 0.6, -0.62, YELLOW, 0xf4c84a));
  attachToBone(body, abdomen, blob(0.46, 0.44, 0.34, 0, 0.6, -1.05, BLACK));
  const tipBase = [0, 0.58, -1.2];
  const tip = makeBone(abdomen, [tipBase[0] - waist[0], tipBase[1] - waist[1], tipBase[2] - waist[2]]);
  attachToBone(body, tip, blob(0.38, 0.36, 0.34, 0, 0.58, -1.4, YELLOW, 0xf4c84a));
  attachToBone(body, tip, blob(0.24, 0.22, 0.3, 0, 0.55, -1.75, BLACK));
  attachToBone(body, tip, bar([0, 0.52, -1.95], [0, 0.42, -2.35], 0.05, BLACK, BLACK)); // 針
  // 頭・目・大あご・触角
  const neck = [0, 0.72, 0.55];
  const head = makeBone(core, neck);
  attachToBone(body, head, blob(0.4, 0.36, 0.34, 0, 0.72, 0.78, ORANGE, YELLOW));
  for (const s of [1, -1]) {
    attachToBone(body, head, blob(0.13, 0.17, 0.12, s * 0.3, 0.8, 0.9, BLACK));
    attachToBone(body, head, bar([s * 0.14, 0.55, 1.0], [s * 0.04, 0.42, 1.14], 0.05, 0x7a3a12, BLACK)); // 大あご
  }
  const feelers = [];
  for (const s of [1, -1]) {
    const f = feeler(body, head, [s * 0.1, 0.95, 0.95], [s * 0.22, 1.2, 1.2], [s * 0.34, 1.12, 1.55], 0.03, BLACK, { origin: neck });
    feelers.push({ ...f, side: s });
  }
  // ぶら下げた脚
  const legs = [];
  for (const s of [1, -1]) {
    [0.4, 0.1, -0.2].forEach((z, i) => {
      const leg = jointLeg(body, [s * 0.3, 0.45, z], [s * 0.55, 0.12, z - 0.12], [s * 0.66, -0.18, z - 0.27], {
        thick: 0.045,
        colors: [ORANGE, BLACK],
        tarsus: [s * 0.68, -0.4, z - 0.3],
        parentBone: core,
      });
      legs.push({ leg, side: s, i });
    });
  }
  finishJoints(body);

  const wings = [];
  for (const s of [1, -1]) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.3, s * 2.0, 0.15, 0.1, s * 1.4, 0, -1.0, 0, 0, 0.3, s * 1.4, 0, -1.0, 0, 0, -0.5], 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, wingMat);
    m.position.set(s * 0.2, 1.05, 0.15);
    body.add(m);
    wings.push({ mesh: m, side: s });
  }

  function pose({ time = 0, attack = 0, asleep, look: lookAt = 0, moving, fly = 1 }) {
    // 飛んでいるときは羽ばたき、地面にいる・眠っているときは、羽を背中に後ろ向きにたたむ
    const flapping = fly > 0.3 && !asleep;
    for (const w of wings) {
      w.mesh.rotation.y = w.side * (flapping ? 0.25 : 1.2);
      w.mesh.rotation.z = w.side * (flapping ? 0.15 + Math.sin(time * 55) * 0.55 : 0.05);
    }
    body.position.y = 0.5 + (asleep ? 0 : Math.sin(time * 6) * 0.1);
    body.rotation.x = attack * 0.3 + (moving && !asleep ? 0.12 : 0); // 進むときは前のめり
    body.rotation.z = asleep ? 0.3 : Math.sin(time * 2.3) * 0.05;
    // おなか：息のたびに上下し、刺すときは前へ大きく曲げて針を出す
    const pump = asleep ? Math.sin(time * 2) * 0.02 : Math.sin(time * 7) * 0.05;
    abdomen.rotation.x = -0.1 + pump - attack * 0.7 - (asleep ? 0.2 : 0); // マイナスが「下・前へ曲げる」向き
    tip.rotation.x = -0.08 + pump * 1.5 - attack * 0.8;
    head.rotation.y = asleep ? 0 : lookAt * 0.6;
    head.rotation.x = asleep ? 0.3 : -attack * 0.2;
    for (const f of feelers) {
      const t = time * 5 + f.side;
      f.a.rotation.x = asleep ? 0.6 : Math.sin(t) * 0.15;
      f.b.rotation.x = Math.sin(t * 1.3) * 0.2;
    }
    for (const l of legs) {
      const sw = Math.sin(time * 6 + l.i * 0.9) * 0.18;
      l.leg.hip.rotation.x = asleep ? 0.5 : sw - attack * 0.5 - (moving ? 0.25 : 0); // 進むと脚が後ろへ流れる。刺すときは前へのばす
      l.leg.knee.rotation.x = asleep ? 0.8 : 0.3 + sw * 0.8;
      l.leg.hip.rotation.z = l.side * (asleep ? -0.4 : 0.1 + sw * 0.3);
      if (l.leg.ankle) l.leg.ankle.rotation.x = sw * 0.6;
    }
  }

  pose({ time: 0 });
  return { group, pose };
}
