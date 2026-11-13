// スズメバチの見た目と動き（敵。空を飛び、飛んでいる小人をおそう）
import * as THREE from 'three';
import { mergeTinted } from '../util.js';
import { bar, blob, mesh } from './parts.js';

const wingMat = new THREE.MeshLambertMaterial({ color: 0xf0e2b8, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
const YELLOW = 0xe8a820;
const ORANGE = 0xd9801c;
const BLACK = 0x221a14;

export function createHornetModel() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = 0.5;
  group.add(body);

  const fixed = [
    // しまもようの腹（黄色と黒を交互に）
    blob(0.5, 0.48, 0.5, 0, 0.6, -0.55, YELLOW, 0xf4c84a),
    blob(0.46, 0.44, 0.34, 0, 0.6, -1.0, BLACK),
    blob(0.38, 0.36, 0.34, 0, 0.58, -1.35, YELLOW, 0xf4c84a),
    blob(0.24, 0.22, 0.3, 0, 0.55, -1.7, BLACK),
    bar([0, 0.52, -1.9], [0, 0.42, -2.3], 0.05, BLACK, BLACK), // 針
    // 胸と頭
    blob(0.44, 0.42, 0.5, 0, 0.7, 0.15, BLACK, 0x4a3a2a),
    blob(0.4, 0.36, 0.34, 0, 0.72, 0.78, ORANGE, YELLOW),
    blob(0.13, 0.17, 0.12, 0.3, 0.8, 0.9, BLACK),
    blob(0.13, 0.17, 0.12, -0.3, 0.8, 0.9, BLACK),
    bar([0.1, 0.95, 0.95], [0.32, 1.25, 1.45], 0.03, BLACK, BLACK),
    bar([-0.1, 0.95, 0.95], [-0.32, 1.25, 1.45], 0.03, BLACK, BLACK),
  ];
  for (const s of [1, -1]) {
    for (const z of [0.4, 0.1, -0.2]) fixed.push(bar([s * 0.3, 0.45, z], [s * 0.7, -0.15, z - 0.25], 0.045, ORANGE, BLACK));
  }
  body.add(mesh(mergeTinted(fixed)));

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

  function pose({ time, attack = 0, asleep }) {
    for (const w of wings) w.mesh.rotation.z = w.side * (asleep ? 0.9 : 0.15 + Math.sin(time * 55) * 0.55);
    body.position.y = 0.5 + (asleep ? 0 : Math.sin(time * 6) * 0.1);
    body.rotation.x = attack * 0.5; // 針を前に出して刺す
  }

  pose({ time: 0 });
  return { group, pose };
}
