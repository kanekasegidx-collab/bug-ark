// ダンゴムシの見た目と動き（歩く・丸くなる・食べる）
import * as THREE from 'three';
import { lerp, tint, lowPolyMaterial } from '../util.js';

const SEGMENTS = 8; // 背中の節の数
const LENGTH = 2.3; // 体の長さ
const BELLY_Y = 0.2; // 歩いているときの、おなかの高さ
const BODY_COLORS = [0x5f6c7a, 0x6a6f7b, 0x54667c, 0x646a70];

const shellMat = lowPolyMaterial({ side: THREE.DoubleSide });

export function createPillbugModel(rng) {
  const group = new THREE.Group();
  const spin = new THREE.Group(); // 転がるときに、玉の中心を軸にして回すための入れ物
  group.add(spin);
  const baseColor = new THREE.Color(BODY_COLORS[Math.floor(rng() * BODY_COLORS.length)]);
  const light = baseColor.clone().lerp(new THREE.Color(0xffffff), 0.28);
  const dark = baseColor.clone().multiplyScalar(0.72);
  const segLen = LENGTH / SEGMENTS;
  const segs = [];
  const legs = [];
  const antennae = [];
  let endHeight = 0;

  for (let i = 0; i < SEGMENTS; i++) {
    const u = (i + 0.5) / SEGMENTS; // 0=おしり、1=頭
    const profile = 0.62 + 0.38 * Math.sin(Math.PI * u);
    const halfW = 0.64 * profile;
    const height = 0.6 * profile;
    if (i === 0) endHeight = height;

    const seg = new THREE.Group();
    const dome = new THREE.SphereGeometry(1, 7, 3, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.scale(halfW, height, segLen * 0.74);
    const tone = i % 2 === 0 ? baseColor : baseColor.clone().multiplyScalar(0.9);
    const plate = new THREE.Mesh(tint(dome, dark.clone().lerp(tone, 0.5).getHex(), light.clone().lerp(tone, 0.55).getHex()), shellMat);
    plate.castShadow = true;
    seg.add(plate);

    // 脚（頭とおしり以外の節に1対ずつ）
    if (i > 0 && i < SEGMENTS - 1) {
      for (const side of [1, -1]) {
        const legGeo = new THREE.BoxGeometry(0.05, 0.27, 0.05);
        legGeo.translate(0, -0.135, 0);
        const leg = new THREE.Mesh(tint(legGeo, 0x3d444d), shellMat);
        leg.position.set(side * halfW * 0.6, 0.03, 0);
        leg.rotation.z = side * 0.55;
        seg.add(leg);
        legs.push({ mesh: leg, phase: i * 1.15 + (side > 0 ? 0 : Math.PI) });
      }
    }

    // 頭：目と触角
    if (i === SEGMENTS - 1) {
      for (const side of [1, -1]) {
        const eye = new THREE.Mesh(tint(new THREE.IcosahedronGeometry(0.055, 0), 0x16181c), shellMat);
        eye.position.set(side * halfW * 0.55, height * 0.42, segLen * 0.55);
        seg.add(eye);
        const antGeo = new THREE.CylinderGeometry(0.018, 0.028, 0.5, 4);
        antGeo.translate(0, 0.25, 0);
        const ant = new THREE.Mesh(tint(antGeo, 0x3d444d), shellMat);
        ant.position.set(side * halfW * 0.3, height * 0.3, segLen * 0.6);
        ant.rotation.set(1.15, 0, -side * 0.45);
        seg.add(ant);
        antennae.push({ mesh: ant, side });
      }
    }

    spin.add(seg);
    // 丸まったときは、節を横に広げ・低くし・前後に伸ばして、すき間のない玉に近づける
    segs.push({ group: seg, plate, s: (u - 0.5) * LENGTH, ballWiden: (0.64 / halfW) * 1.12 });
  }

  const BALL_FLATTEN = 0.72;
  const ballRadius = LENGTH / (Math.PI * 2);
  const curledTopY = ballRadius * 2 + endHeight * BALL_FLATTEN + 0.02;
  const headParts = segs[segs.length - 1].group.children.filter((c) => c !== segs[segs.length - 1].plate);

  /**
   * 姿勢を決める。curl は 0（のびている）〜1（まん丸）。
   * 背骨を円弧に沿って曲げていくことで、丸くなる動きを作っている。
   */
  const spinY = curledTopY - ballRadius; // 丸まったときの玉の中心の高さ
  spin.position.y = spinY;

  function pose({ curl, time, moving, eating, roll = 0 }) {
    const k = (curl * Math.PI * 2) / LENGTH;
    const y0 = lerp(BELLY_Y, curledTopY, curl) - spinY;
    spin.rotation.x = roll;
    for (let i = 0; i < segs.length; i++) {
      const sg = segs[i];
      const theta = sg.s * k;
      if (k < 1e-4) {
        sg.group.position.set(0, y0, sg.s);
      } else {
        sg.group.position.set(0, y0 - (1 - Math.cos(theta)) / k, Math.sin(theta) / k);
      }
      let rx = theta;
      if (eating && i === segs.length - 1) rx += 0.18 + Math.sin(time * 20) * 0.1; // もぐもぐ
      sg.group.rotation.x = rx;
      sg.plate.scale.set(lerp(1, sg.ballWiden, curl), lerp(1, BALL_FLATTEN, curl), lerp(1, 1.9, curl));
    }
    for (const part of headParts) part.visible = curl < 0.5; // 丸まったら目と触角はしまう
    for (const l of legs) {
      l.mesh.rotation.x = moving ? Math.sin(time * 16 + l.phase) * 0.55 : 0;
    }
    for (const a of antennae) {
      a.mesh.rotation.x = 1.15 + Math.sin(time * 3.1 + a.side) * 0.14;
    }
    group.rotation.z = moving ? Math.sin(time * 8) * 0.025 : 0;
  }

  pose({ curl: 0, time: 0, moving: false, eating: false });
  return { group, pose };
}
