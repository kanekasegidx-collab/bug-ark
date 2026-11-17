// ダンゴムシの見た目と動き（歩く・丸くなる・食べる）
// 背中の節が1枚ずつ動いて丸くなる。脚は、前から後ろへ波が伝わるように、順番に動く。
import * as THREE from 'three';
import { lerp, tint, lowPolyMaterial } from '../util.js';
import { makeBone, attachToBone, finishJoints, feeler } from './parts.js';

const SEGMENTS = 8; // 背中の節の数
const LENGTH = 2.3; // 体の長さ
const BELLY_Y = 0.2; // 歩いているときの、おなかの高さ
const BODY_COLORS = [0x5f6c7a, 0x6a6f7b, 0x54667c, 0x646a70];
const LEG = 0x3d444d;

const shellMat = lowPolyMaterial({ side: THREE.DoubleSide });

export function createPillbugModel(rng) {
  const group = new THREE.Group();
  const spin = new THREE.Group(); // 転がるときに、玉の中心を軸にして回すための入れ物
  group.add(spin);
  const baseColor = new THREE.Color(BODY_COLORS[Math.floor(rng() * BODY_COLORS.length)]);
  const light = baseColor.clone().lerp(new THREE.Color(0xffffff), 0.28);
  const dark = baseColor.clone().multiplyScalar(0.72);
  const segLen = LENGTH / SEGMENTS;
  const add = (bone, geo) => attachToBone(spin, bone, geo, shellMat);

  const BALL_FLATTEN = 0.72;
  const ballRadius = LENGTH / (Math.PI * 2);
  const endHeight = 0.6 * (0.62 + 0.38 * Math.sin((Math.PI * 0.5) / SEGMENTS));
  const curledTopY = ballRadius * 2 + endHeight * BALL_FLATTEN + 0.02;
  const spinY = curledTopY - ballRadius; // 丸まったときの玉の中心の高さ
  spin.position.y = spinY;
  const restY = BELLY_Y - spinY; // のびているときの、節の高さ（入れ物から見て）

  const segs = [];
  const legs = [];
  const feelers = [];
  let face = null;

  for (let i = 0; i < SEGMENTS; i++) {
    const u = (i + 0.5) / SEGMENTS; // 0=おしり、1=頭
    const profile = 0.62 + 0.38 * Math.sin(Math.PI * u);
    const halfW = 0.64 * profile;
    const height = 0.6 * profile;
    const s = (u - 0.5) * LENGTH;
    const at = [0, restY, s]; // この節の、のびているときの位置

    const bone = makeBone(spin, at);
    const plate = makeBone(bone, [0, 0, 0]); // 背中の板（丸まるときに形を変える）
    const dome = new THREE.SphereGeometry(1, 7, 3, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.scale(halfW, height, segLen * 0.74);
    dome.translate(at[0], at[1], at[2]);
    const tone = i % 2 === 0 ? baseColor : baseColor.clone().multiplyScalar(0.9);
    add(plate, tint(dome, dark.clone().lerp(tone, 0.5).getHex(), light.clone().lerp(tone, 0.55).getHex()));

    // 脚（頭とおしり以外の節に1対ずつ）
    if (i > 0 && i < SEGMENTS - 1) {
      for (const side of [1, -1]) {
        const root = [side * halfW * 0.6, 0.03, 0];
        const hip = makeBone(bone, root);
        const legGeo = new THREE.BoxGeometry(0.05, 0.27, 0.05);
        legGeo.translate(0, -0.135, 0);
        legGeo.rotateZ(side * 0.55);
        legGeo.translate(at[0] + root[0], at[1] + root[1], at[2] + root[2]);
        add(hip, tint(legGeo, LEG));
        legs.push({ hip, side, phase: i * 1.15 + (side > 0 ? 0 : Math.PI) });
      }
    }

    // 頭：目と触角（丸まったら、しまう）
    if (i === SEGMENTS - 1) {
      face = makeBone(bone, [0, 0, 0]);
      for (const side of [1, -1]) {
        const eye = new THREE.IcosahedronGeometry(0.055, 0);
        eye.translate(at[0] + side * halfW * 0.55, at[1] + height * 0.42, at[2] + segLen * 0.55);
        add(face, tint(eye, 0x16181c));
        const b = [at[0] + side * halfW * 0.3, at[1] + height * 0.3, at[2] + segLen * 0.6];
        const f = feeler(spin, face, b, [b[0] + side * 0.1, b[1] + 0.08, b[2] + 0.24], [b[0] + side * 0.2, b[1] - 0.02, b[2] + 0.46], 0.028, LEG, { origin: at, material: shellMat });
        feelers.push({ ...f, side });
      }
    }

    // 丸まったときは、節を横に広げ・低くし・前後に伸ばして、すき間のない玉に近づける
    segs.push({ bone, plate, s, ballWiden: (0.64 / halfW) * 1.12 });
  }
  finishJoints(spin);

  const LEG_K = 16; // 歩いた距離を、脚の動きの周期に直す係数（短い脚なので細かく動く）

  /**
   * 姿勢を決める。curl は 0（のびている）〜1（まん丸）。
   * 背骨を円弧に沿って曲げていくことで、丸くなる動きを作っている。
   */
  function pose(a) {
    const { curl = 0, time = 0, moving, eating, roll = 0 } = a;
    const k = (curl * Math.PI * 2) / LENGTH;
    const y0 = lerp(BELLY_Y, curledTopY, curl) - spinY;
    const ph = a.gait != null ? a.gait * LEG_K : time * 16;
    spin.rotation.x = roll;
    for (let i = 0; i < segs.length; i++) {
      const sg = segs[i];
      const theta = sg.s * k;
      if (k < 1e-4) {
        sg.bone.position.set(0, y0, sg.s);
      } else {
        sg.bone.position.set(0, y0 - (1 - Math.cos(theta)) / k, Math.sin(theta) / k);
      }
      let rx = theta;
      if (eating && i === segs.length - 1) rx += 0.18 + Math.sin(time * 20) * 0.1; // もぐもぐ
      // 歩くと、節がわずかに波うつ
      if (moving && curl < 0.1) rx += Math.sin(ph * 0.5 - i * 0.9) * 0.025;
      sg.bone.rotation.x = rx;
      sg.plate.scale.set(lerp(1, sg.ballWiden, curl), lerp(1, BALL_FLATTEN, curl), lerp(1, 1.9, curl));
    }
    face.scale.setScalar(curl < 0.5 ? 1 : 0.001); // 丸まったら目と触角はしまう
    for (const l of legs) {
      const w = moving ? ph + l.phase : 0;
      l.hip.rotation.x = moving ? Math.sin(w) * 0.55 : l.hip.rotation.x * 0.8;
      l.hip.rotation.z = moving ? l.side * Math.max(0, Math.cos(w)) * 0.3 : l.hip.rotation.z * 0.8; // ふりだすときは持ち上げる
      l.hip.scale.setScalar(curl < 0.6 ? 1 : 0.001); // 丸まったら脚もしまう
    }
    // 触角：歩いているあいだは、交互に地面をたたく
    for (const f of feelers) {
      const t = time * (moving ? 11 : 3.1) + f.side * 1.6;
      f.a.rotation.x = Math.sin(t) * (moving ? 0.3 : 0.14);
      f.a.rotation.y = f.side * Math.sin(t * 0.5) * 0.2;
      f.b.rotation.x = 0.1 + Math.sin(t + 1) * 0.2;
    }
    group.rotation.z = moving ? Math.sin(ph * 0.5) * 0.025 : 0;
  }

  pose({ curl: 0, time: 0, moving: false, eating: false });
  return { group, pose };
}
