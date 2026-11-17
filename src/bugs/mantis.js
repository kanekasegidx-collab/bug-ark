// カマキリの見た目と動き（敵。ゆらゆら歩く・カマをふり下ろす）
import * as THREE from 'three';
import { mergeTinted } from '../util.js';
import { bar, blob, mesh, jointLeg, stepLeg, restLeg } from './parts.js';

const GREEN = 0x5c9a34;
const LIGHT = 0x9ccb58;
const DARK = 0x3a6422;
const wingMat = new THREE.MeshLambertMaterial({ color: 0xe8f0c8, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });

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
  body.add(mesh(mergeTinted(fixed)));

  // 歩くための4本の脚（関節ごとに動く）
  const legs = [];
  for (const s of [1, -1]) {
    [[0.0, 0.7], [-0.9, -1.3]].forEach(([z, fz], i) => {
      const leg = jointLeg(body, [s * 0.3, 1.55, z], [s * 1.2, 2.1, z + fz * 0.5], [s * 1.75, 0, z + fz], { thick: 0.07, colors: [GREEN, DARK] });
      legs.push({ leg, side: s, phase: (i % 2 === 0 ? 0 : Math.PI) + (s > 0 ? 0 : Math.PI) });
    });
  }

  // うすい羽（飛ぶときだけ見える）。長い前羽の下から広がる
  const wings = [];
  for (const s of [1, -1]) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, s * 2.6, 0.2, -0.6, s * 2.0, 0.1, -2.8, 0, 0, 0, s * 2.0, 0.1, -2.8, s * 0.3, 0, -2.5], 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, wingMat);
    m.position.set(s * 0.25, 1.95, -0.6);
    m.visible = false;
    body.add(m);
    wings.push({ mesh: m, side: s });
  }

  // カマ（肩を軸にして、ふり下ろす）
  const claws = [];
  for (const s of [1, -1]) {
    const elbow = [s * 0.15, 0.2, 1.15];
    const tip = [s * 0.1, -0.95, 1.0];
    const m = mesh(mergeTinted([bar([0, 0, 0], elbow, 0.16, GREEN, LIGHT)])); // 肩から肘までの太い部分
    m.position.set(s * 0.32, 2.75, 1.0);
    body.add(m);
    // 肘から先（ひじで折れ曲がる）
    const fore = new THREE.Group();
    fore.position.set(...elbow);
    const forearm = mesh(
      mergeTinted([
        bar([0, 0, 0], [tip[0] - elbow[0], tip[1] - elbow[1], tip[2] - elbow[2]], 0.11, LIGHT, DARK),
        bar([s * 0.12 - elbow[0], -0.3 - elbow[1], 1.1 - elbow[2]], [s * 0.12 - elbow[0], -0.35 - elbow[1], 0.8 - elbow[2]], 0.04, DARK, DARK),
        bar([s * 0.12 - elbow[0], -0.6 - elbow[1], 1.05 - elbow[2]], [s * 0.12 - elbow[0], -0.65 - elbow[1], 0.78 - elbow[2]], 0.04, DARK, DARK),
      ])
    );
    fore.add(forearm);
    m.add(fore);
    claws.push(m);
    m.userData.fore = fore;
  }

  function pose({ time, moving, attack = 0, asleep, fly = 0 }) {
    const sway = Math.sin(time * 1.7) * 0.06;
    body.rotation.z = sway + (moving ? Math.sin(time * 7) * 0.03 : 0);
    body.rotation.x = asleep ? 0.35 : attack * 0.25 - fly * 0.3;
    body.position.y = (asleep ? -0.6 : 0) + fly * Math.sin(time * 6) * 0.12;
    // 鎌：肩を振り下ろし、ひじを伸ばして打つ。ふだんはひじをたたんでかまえる
    for (const c of claws) {
      c.rotation.x = -0.35 + attack * 1.25 + (asleep ? 0.9 : 0) - fly * 0.3;
      c.userData.fore.rotation.x = 0.25 - attack * 0.55 + Math.sin(time * 1.3) * 0.04;
    }
    // 歩くときの脚は関節ごとに、ゆっくり慎重に。飛ぶときは後ろへたたむ
    for (const l of legs) {
      if (moving && fly < 0.3) stepLeg(l.leg, l.side, time * 6 + l.phase, { swing: 0.3, lift: 0.35, flex: 0.6 });
      else restLeg(l.leg);
      if (fly > 0.05) l.leg.hip.rotation.x = -0.5 * fly;
      else l.leg.hip.rotation.x *= 0.8;
    }
    for (const w of wings) {
      w.mesh.visible = fly > 0.08;
      w.mesh.rotation.z = w.side * (0.15 + Math.sin(time * 38) * 0.55) * fly;
    }
  }

  pose({ time: 0, moving: false });
  return { group, pose };
}
