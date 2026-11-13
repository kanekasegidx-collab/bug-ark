// カマキリの見た目と動き（敵。ゆらゆら歩く・カマをふり下ろす）
import * as THREE from 'three';
import { mergeTinted } from '../util.js';
import { bar, blob, mesh } from './parts.js';

const GREEN = 0x5c9a34;
const LIGHT = 0x9ccb58;
const DARK = 0x3a6422;

export function createMantisModel() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const fixed = [
    // おなか・たたんだ羽
    blob(0.5, 0.45, 1.7, 0, 1.55, -1.3, GREEN, LIGHT),
    blob(0.42, 0.2, 1.6, 0, 1.92, -1.35, DARK, 0x7a9a3a),
    // 長い胸（ななめに立ち上がる）
    bar([0, 1.6, 0.1], [0, 3.05, 1.25], 0.2, GREEN, LIGHT),
    // 三角の頭と大きな目
    blob(0.5, 0.3, 0.32, 0, 3.28, 1.42, GREEN, LIGHT, 0),
    blob(0.15, 0.17, 0.15, 0.4, 3.36, 1.5, 0x20301a),
    blob(0.15, 0.17, 0.15, -0.4, 3.36, 1.5, 0x20301a),
    bar([0.12, 3.5, 1.45], [0.5, 4.2, 1.2], 0.03, DARK, DARK),
    bar([-0.12, 3.5, 1.45], [-0.5, 4.2, 1.2], 0.03, DARK, DARK),
  ];
  // 歩くための4本の脚
  for (const s of [1, -1]) {
    for (const [z, fz] of [[0.0, 0.7], [-0.9, -1.3]]) {
      const knee = [s * 1.2, 2.1, z + fz * 0.5];
      fixed.push(bar([s * 0.3, 1.55, z], knee, 0.07, GREEN, DARK));
      fixed.push(bar(knee, [s * 1.75, 0, z + fz], 0.05, DARK, DARK));
    }
  }
  body.add(mesh(mergeTinted(fixed)));

  // カマ（肩を軸にして、ふり下ろす）
  const claws = [];
  for (const s of [1, -1]) {
    const elbow = [s * 0.15, 0.2, 1.15];
    const tip = [s * 0.1, -0.95, 1.0];
    const m = mesh(
      mergeTinted([
        bar([0, 0, 0], elbow, 0.16, GREEN, LIGHT),
        bar(elbow, tip, 0.11, LIGHT, DARK),
        bar([s * 0.12, -0.3, 1.1], [s * 0.12, -0.35, 0.8], 0.04, DARK, DARK),
        bar([s * 0.12, -0.6, 1.05], [s * 0.12, -0.65, 0.78], 0.04, DARK, DARK),
      ])
    );
    m.position.set(s * 0.32, 2.75, 1.0);
    body.add(m);
    claws.push(m);
  }

  function pose({ time, moving, attack = 0, asleep }) {
    const sway = Math.sin(time * 1.7) * 0.06;
    body.rotation.z = sway + (moving ? Math.sin(time * 7) * 0.03 : 0);
    body.rotation.x = asleep ? 0.35 : attack * 0.25;
    body.position.y = asleep ? -0.6 : 0;
    for (const c of claws) c.rotation.x = -0.35 + attack * 1.25 + (asleep ? 0.9 : 0);
  }

  pose({ time: 0, moving: false });
  return { group, pose };
}
