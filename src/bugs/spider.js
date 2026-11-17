// クモ（ハエトリグモ）の見た目と動き（敵。すばやく歩き、とびかかる）
// 相手のほうへ体ごと向きなおり、前脚を高く上げてかまえる。口のわきの小さな腕（触肢）を、いつも動かしている。
import * as THREE from 'three';
import { bar, blob, makeBone, attachToBone, finishJoints, jointLeg, feeler, stepLeg, restLeg, gaitK, walkPhase } from './parts.js';

const DARK = 0x2a231e;
const BROWN = 0x5a4634;

export function createSpiderModel() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const core = makeBone(body, [0, 0, 0]);
  const waist = [0, 0.95, -0.2];
  const abdomen = makeBone(core, waist);
  attachToBone(body, abdomen, blob(0.75, 0.6, 0.85, 0, 0.95, -0.85, DARK, BROWN));
  attachToBone(body, abdomen, blob(0.3, 0.12, 0.45, 0, 1.5, -0.85, 0xd9d2c0)); // 白いもよう
  attachToBone(body, core, blob(0.62, 0.5, 0.62, 0, 0.95, 0.3, DARK, BROWN));
  // きば
  for (const s of [1, -1]) attachToBone(body, core, bar([s * 0.2, 0.75, 0.85], [s * 0.14, 0.4, 1.05], 0.08, 0x8a2a1a, 0x8a2a1a));
  // 前を向いた大きな目（ハエトリグモの特徴）と、小さな目
  for (const s of [1, -1]) {
    attachToBone(body, core, blob(0.16, 0.16, 0.1, s * 0.2, 1.1, 0.9, 0x0c0c10));
    attachToBone(body, core, blob(0.09, 0.09, 0.06, s * 0.48, 1.12, 0.78, 0x0c0c10));
  }
  // 触肢（口のわきの小さな腕）
  const palps = [];
  for (const s of [1, -1]) {
    const f = feeler(body, core, [s * 0.3, 0.82, 0.8], [s * 0.34, 0.7, 1.1], [s * 0.26, 0.42, 1.2], 0.07, 0xb9a98a);
    palps.push({ ...f, side: s });
  }

  // 脚（左右4本ずつ）
  const legs = [];
  [0.75, 0.35, -0.05, -0.45].forEach((z, i) => {
    for (const s of [1, -1]) {
      const spread = (1.5 - i) * 0.55;
      const root = [s * 0.45, 0.85, z];
      const knee = [root[0] + s * 1.0, 1.6, z + spread * 0.6];
      const foot = [root[0] + s * 1.7, 0.14, z + spread * 1.3];
      const tarsus = [foot[0] + s * 0.3, 0, foot[2] + spread * 0.2];
      const leg = jointLeg(body, root, knee, foot, { thick: 0.1, colors: [DARK, BROWN], tarsus, parentBone: core });
      legs.push({ leg, side: s, i, phase: (i % 2 === 0) === s > 0 ? 0 : Math.PI });
    }
  });
  finishJoints(body);

  const GAIT = { swing: 0.36, lift: 0.5, flex: 0.85, duty: 0.58 };
  const K = gaitK(GAIT.swing, legs[2].leg.reach, GAIT.duty);
  let alert = 0;

  function pose(a) {
    const { time = 0, moving, attack = 0, asleep, look: lookAt = 0, charging } = a;
    const ph = walkPhase(a, K, 20);
    // 相手が近いと、前脚を上げてかまえる（ハエトリグモのしぐさ）
    const wantAlert = !asleep && (attack > 0.05 || charging || Math.abs(lookAt) > 0.01) ? 1 : 0;
    alert += (wantAlert - alert) * 0.1;
    for (const l of legs) {
      // いちばん前の脚：かまえ・とびかかりで高く上げる
      const raise = l.i === 0 ? (asleep ? 0 : alert * 0.35 * (moving ? 0.3 : 1)) + attack * 0.7 : 0;
      l.leg.base.z = l.side * raise;
      const kneeRest = asleep ? l.side * 0.5 : -l.side * raise * 0.6; // 眠ると脚をちぢめる
      if (moving && !asleep) {
        stepLeg(l.leg, l.side, ph + l.phase, GAIT);
        l.leg.knee.rotation.z += kneeRest;
      } else restLeg(l.leg, 0.25, kneeRest);
    }
    body.position.y = asleep ? -0.35 : moving ? Math.abs(Math.sin(ph)) * 0.04 : Math.sin(time * 2) * 0.01;
    body.position.z = attack * 0.6;
    body.rotation.x = -attack * 0.3 - alert * 0.06; // とびかかるときは、体を起こす
    body.rotation.y = asleep ? 0 : lookAt * 0.45; // 体ごと相手を見る
    abdomen.rotation.x = asleep ? 0.1 : Math.sin(time * 2.6) * 0.025 + (moving ? Math.sin(ph * 2) * 0.03 : 0) - attack * 0.2;
    abdomen.rotation.y = moving ? -Math.sin(ph) * 0.05 : 0;
    for (const p of palps) {
      const t = time * 9 + p.side * 2;
      p.a.rotation.x = asleep ? 0.3 : Math.sin(t) * 0.25;
      p.b.rotation.x = asleep ? 0.3 : Math.sin(t + 1.2) * 0.3;
    }
  }

  pose({ time: 0, moving: false });
  return { group, pose };
}
