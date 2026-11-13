// クモ（ハエトリグモ）の見た目と動き（敵。すばやく歩き、とびかかる）
import * as THREE from 'three';
import { mergeTinted } from '../util.js';
import { bar, blob, mesh } from './parts.js';

const DARK = 0x2a231e;
const BROWN = 0x5a4634;

export function createSpiderModel() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const fixed = [
    blob(0.75, 0.6, 0.85, 0, 0.95, -0.85, DARK, BROWN),
    blob(0.62, 0.5, 0.62, 0, 0.95, 0.3, DARK, BROWN),
    // 白いもよう
    blob(0.3, 0.12, 0.45, 0, 1.5, -0.85, 0xd9d2c0),
    // きば
    bar([0.2, 0.75, 0.85], [0.14, 0.4, 1.05], 0.08, 0x8a2a1a, 0x8a2a1a),
    bar([-0.2, 0.75, 0.85], [-0.14, 0.4, 1.05], 0.08, 0x8a2a1a, 0x8a2a1a),
  ];
  // 前を向いた大きな目（ハエトリグモの特徴）と、小さな目
  for (const s of [1, -1]) {
    fixed.push(blob(0.16, 0.16, 0.1, s * 0.2, 1.1, 0.9, 0x0c0c10));
    fixed.push(blob(0.09, 0.09, 0.06, s * 0.48, 1.12, 0.78, 0x0c0c10));
  }
  body.add(mesh(mergeTinted(fixed)));

  const legs = [];
  [0.75, 0.35, -0.05, -0.45].forEach((z, i) => {
    for (const s of [1, -1]) {
      const spread = (1.5 - i) * 0.55;
      const knee = [s * 1.0, 0.75, spread * 0.6];
      const foot = [s * 1.75, -0.85, spread * 1.3];
      const m = mesh(mergeTinted([bar([0, 0, 0], knee, 0.1, DARK, BROWN), bar(knee, foot, 0.07, BROWN, DARK)]));
      m.position.set(s * 0.45, 0.85, z);
      body.add(m);
      legs.push({ mesh: m, phase: (i % 2 === 0 ? 0 : Math.PI) + (s > 0 ? 0 : Math.PI) });
    }
  });

  function pose({ time, moving, attack = 0, asleep }) {
    for (const l of legs) l.mesh.rotation.y = moving ? Math.sin(time * 20 + l.phase) * 0.35 : 0;
    body.position.y = asleep ? -0.35 : moving ? Math.abs(Math.sin(time * 10)) * 0.06 : 0;
    body.position.z = attack * 0.6;
    body.rotation.x = -attack * 0.3; // とびかかるときは、体を起こす
  }

  pose({ time: 0, moving: false });
  return { group, pose };
}
