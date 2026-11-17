// バッタの見た目と動き（歩く・はねる・大ジャンプ）
import * as THREE from 'three';
import { mergeTinted } from '../util.js';
import { bar, blob, mesh, jointLeg, stepLeg, restLeg } from './parts.js';

const GREEN = 0x6aa83a;
const LIGHT = 0xa6d45e;
const DARK = 0x3d6a26;

export function createGrasshopperModel() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const fixed = [
    blob(0.42, 0.42, 1.45, 0, 0.95, -0.15, GREEN, LIGHT),
    blob(0.4, 0.46, 0.42, 0, 1.08, 1.4, GREEN, LIGHT),
    // たたんだ羽
    blob(0.3, 0.14, 1.25, 0, 1.36, -0.55, DARK, 0x7a8f3a),
    // 触角
    bar([0.14, 1.4, 1.6], [0.42, 1.95, 2.5], 0.035, DARK, DARK),
    bar([-0.14, 1.4, 1.6], [-0.42, 1.95, 2.5], 0.035, DARK, DARK),
  ];
  for (const s of [1, -1]) {
    fixed.push(blob(0.1, 0.13, 0.1, s * 0.3, 1.22, 1.58, 0x1a1a14));
  }
  body.add(mesh(mergeTinted(fixed)));

  // 前の脚・まん中の脚（関節ごとに動く）
  const walkers = [];
  for (const s of [1, -1]) {
    [1.0, 0.35].forEach((z, i) => {
      const leg = jointLeg(body, [s * 0.3, 0.8, z], [s * 0.75, 0.55, z + 0.15], [s * 0.85, 0, z + 0.3], { thick: 0.06, colors: [GREEN, DARK] });
      walkers.push({ leg, side: s, phase: (i % 2 === 0 ? 0 : Math.PI) + (s > 0 ? 0 : Math.PI) });
    });
  }

  // 大きな後ろ脚（付け根を軸にして、のばしたり曲げたりする）
  const hind = [];
  for (const s of [1, -1]) {
    const upper = mesh(mergeTinted([bar([0, 0, 0], [0.25, 1.05, -1.0], 0.17, GREEN, LIGHT)]));
    upper.position.set(s * 0.42, 0.9, -0.3);
    upper.scale.x = s;
    const lower = mesh(mergeTinted([bar([0, 0, 0], [0.05, -1.95, -0.25], 0.06, DARK, DARK)]));
    lower.position.set(0.25, 1.05, -1.0);
    upper.add(lower);
    body.add(upper);
    hind.push({ upper, lower });
  }

  function pose({ time, moving, fly = 0, asleep }) {
    const stretch = fly; // 空中では後ろ脚をのばす
    for (const h of hind) {
      h.upper.rotation.x = -stretch * 0.9 + (moving && fly < 0.2 ? Math.sin(time * 14) * 0.12 : 0);
      h.lower.rotation.x = stretch * 0.8;
    }
    for (const w of walkers) {
      if (moving && fly < 0.2) stepLeg(w.leg, w.side, time * 9 + w.phase, { swing: 0.35, lift: 0.5, flex: 0.8 });
      else restLeg(w.leg);
      if (fly > 0.2) w.leg.hip.rotation.x = -0.6 * fly; // 空中では前脚を後ろへそろえる
      else w.leg.hip.rotation.x *= 0.8;
    }
    const hop = moving && fly < 0.2 ? Math.abs(Math.sin(time * 9)) * 0.22 : 0;
    body.position.y = hop + Math.sin(time * 2.4) * 0.015 - (asleep ? 0.2 : 0);
    body.rotation.x = -fly * 0.25;
  }

  pose({ time: 0, moving: false, fly: 0 });
  return { group, pose };
}
