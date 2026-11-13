// モンシロチョウの見た目と動き（とまって羽をゆっくり動かす・ひらひら飛ぶ）
import * as THREE from 'three';
import { mergeTinted, lowPolyMaterial } from '../util.js';
import { bar, blob, mesh } from './parts.js';

const wingMat = lowPolyMaterial({ side: THREE.DoubleSide });
const WHITE = [0.96, 0.95, 0.88];
const TIP = [0.2, 0.2, 0.18];
const BASE = [0.78, 0.8, 0.68];

/** 片側の羽（前羽と後ろ羽）。x がプラスの側に広がる形で作る */
function wingGeometry() {
  // [x, z, 色]
  const tris = [
    // 前羽
    [[0, 0.55, BASE], [1.75, 1.15, TIP], [1.5, -0.05, WHITE]],
    [[0, 0.55, BASE], [1.5, -0.05, WHITE], [0, 0.0, BASE]],
    // 後ろ羽
    [[0, 0.0, BASE], [1.35, -0.2, WHITE], [0.95, -1.15, WHITE]],
    [[0, 0.0, BASE], [0.95, -1.15, WHITE], [0, -0.6, BASE]],
  ];
  const pos = [];
  const col = [];
  for (const tri of tris) {
    for (const [x, z, c] of tri) {
      pos.push(x, 0, z);
      col.push(...c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

export function createButterflyModel(rng) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(1.45); // 小人を乗せられる大きさにする
  group.add(body);

  body.add(
    mesh(
      mergeTinted([
        blob(0.13, 0.13, 0.75, 0, 0.5, -0.1, 0x2a2a26, 0x55554a),
        blob(0.17, 0.16, 0.17, 0, 0.56, 0.72, 0x2a2a26),
        bar([0.06, 0.62, 0.82], [0.3, 1.0, 1.5], 0.022, 0x2a2a26, 0x2a2a26),
        bar([-0.06, 0.62, 0.82], [-0.3, 1.0, 1.5], 0.022, 0x2a2a26, 0x2a2a26),
      ])
    )
  );

  const geo = wingGeometry();
  const wings = [];
  for (const s of [1, -1]) {
    const pivot = new THREE.Group();
    pivot.position.set(s * 0.08, 0.6, 0);
    const m = mesh(geo, wingMat);
    m.scale.x = s;
    pivot.add(m);
    body.add(pivot);
    wings.push({ pivot, side: s });
  }
  const offset = rng() * 6;

  function pose({ time, fly = 0 }) {
    const t = time + offset;
    // とまっているときは羽を立ててゆっくり開閉し、飛ぶときは大きく速くはばたく
    const rest = 1.05 + Math.sin(t * 2.2) * 0.28;
    const flap = 0.15 + Math.sin(t * 15) * 0.95;
    const angle = rest + (flap - rest) * fly;
    for (const w of wings) w.pivot.rotation.z = w.side * angle;
    body.position.y = fly * Math.sin(t * 15 + 1.6) * 0.16;
    body.rotation.x = -fly * 0.12;
  }

  pose({ time: 0, fly: 0 });
  return { group, pose };
}
