// モンシロチョウの見た目と動き（とまって羽をゆっくり動かす・ひらひら飛ぶ）
import * as THREE from 'three';
import { lowPolyMaterial } from '../util.js';
import { bar, blob, mesh, makeBone, attachToBone, finishJoints, jointLeg, feeler } from './parts.js';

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

  // 胸（中心）・腹・頭
  const core = makeBone(body, [0, 0, 0]);
  attachToBone(body, core, blob(0.15, 0.15, 0.3, 0, 0.52, 0.35, 0x2a2a26, 0x55554a));
  const waist = [0, 0.5, 0.12];
  const abdomen = makeBone(core, waist);
  attachToBone(body, abdomen, blob(0.12, 0.12, 0.55, 0, 0.5, -0.35, 0x2a2a26, 0x55554a));
  const neck = [0, 0.56, 0.6];
  const head = makeBone(core, neck);
  attachToBone(body, head, blob(0.17, 0.16, 0.17, 0, 0.56, 0.72, 0x2a2a26));
  for (const s of [1, -1]) attachToBone(body, head, blob(0.07, 0.08, 0.07, s * 0.13, 0.6, 0.78, 0x101010, 0x101010, 0));
  // 先がふくらんだ触角
  const feelers = [];
  for (const s of [1, -1]) {
    const f = feeler(body, head, [s * 0.06, 0.62, 0.82], [s * 0.18, 0.84, 1.18], [s * 0.3, 1.0, 1.5], 0.022, 0x2a2a26, { origin: neck });
    attachToBone(body, f.b, blob(0.04, 0.04, 0.06, s * 0.3, 1.0, 1.5, 0x2a2a26, 0x2a2a26, 0));
    feelers.push({ ...f, side: s });
  }
  // 蜜を吸う口（ふだんは丸めている）
  const mouth = makeBone(head, [0, 0.46 - neck[1], 0.84 - neck[2]]);
  attachToBone(body, mouth, bar([0, 0.46, 0.84], [0, 0.3, 0.98], 0.02, 0x2a2a26, 0x2a2a26));
  // 細い脚（とまるときに体をささえる）
  const legs = [];
  for (const s of [1, -1]) {
    [0.5, 0.36, 0.22].forEach((z, i) => {
      const leg = jointLeg(body, [s * 0.08, 0.44, z], [s * 0.3, 0.34, z + (1 - i) * 0.12], [s * 0.36, 0.02, z + (1 - i) * 0.2], { thick: 0.022, colors: [0x2a2a26, 0x2a2a26], parentBone: core });
      legs.push({ leg, side: s });
    });
  }
  finishJoints(body);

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

  function pose({ time = 0, fly = 0, eating, look: lookAt = 0 }) {
    const t = time + offset;
    // とまっているときは羽を立ててゆっくり開閉し、飛ぶときは大きく速くはばたく
    const rest = 1.05 + Math.sin(t * 2.2) * 0.28;
    const flap = 0.15 + Math.sin(t * 15) * 0.95;
    const angle = rest + (flap - rest) * fly;
    for (const w of wings) w.pivot.rotation.z = w.side * angle;
    // はばたくたびに、体が上下にゆれ、おなかが逆向きにしなる
    body.position.y = fly * Math.sin(t * 15 + 1.6) * 0.16;
    body.rotation.x = -fly * 0.12;
    abdomen.rotation.x = fly * (0.15 + Math.sin(t * 15 + 0.4) * 0.22) + (1 - fly) * Math.sin(t * 2.2) * 0.03;
    head.rotation.y = lookAt * 0.4 * (1 - fly);
    for (const f of feelers) {
      f.a.rotation.x = Math.sin(t * 1.9 + f.side) * 0.1 - fly * 0.25;
      f.a.rotation.z = f.side * Math.sin(t * 1.3) * 0.08;
    }
    // 蜜を吸うときだけ、口をのばす
    mouth.rotation.x = eating ? -0.5 + Math.sin(t * 9) * 0.08 : 0.9;
    mouth.scale.setScalar(eating ? 1.6 : 0.6);
    // 飛ぶときは、脚を体にたたむ
    for (const l of legs) {
      l.leg.hip.rotation.z = l.side * fly * 0.9;
      l.leg.knee.rotation.z = l.side * fly * 0.8;
    }
  }

  pose({ time: 0, fly: 0 });
  return { group, pose };
}
