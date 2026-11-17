// ホタルの見た目と動き（夜に光りながら飛ぶ）
import * as THREE from 'three';
import { lowPolyMaterial } from '../util.js';
import { blob, makeBone, attachToBone, finishJoints, jointLeg, feeler } from './parts.js';

const wingMat = new THREE.MeshLambertMaterial({ color: 0xdfe8d8, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false });
const shellMat = lowPolyMaterial({ side: THREE.DoubleSide });

export function createFireflyModel(rng) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(1.3);
  group.add(body);

  const add = (bone, geo) => attachToBone(body, bone, geo, shellMat);
  const core = makeBone(body, [0, 0, 0]);
  add(core, blob(0.3, 0.26, 0.75, 0, 0.55, -0.15, 0x1c1c1a, 0x33332e));
  add(core, blob(0.3, 0.22, 0.28, 0, 0.6, 0.62, 0xb8323a, 0xd9534b)); // 赤い胸
  const neck = [0, 0.56, 0.85];
  const head = makeBone(core, neck);
  add(head, blob(0.17, 0.15, 0.15, 0, 0.56, 0.95, 0x1c1c1a)); // 黒い頭
  const feelers = [];
  for (const s of [1, -1]) {
    const f = feeler(body, head, [s * 0.08, 0.62, 1.0], [s * 0.2, 0.78, 1.28], [s * 0.3, 0.9, 1.55], 0.02, 0x1c1c1a, { origin: neck, material: shellMat });
    feelers.push({ ...f, side: s });
  }
  // ぶら下げた細い脚
  const legs = [];
  for (const s of [1, -1]) {
    [0.5, 0.2, -0.1].forEach((z, i) => {
      const leg = jointLeg(body, [s * 0.14, 0.4, z], [s * 0.34, 0.28, z - 0.06], [s * 0.4, 0.04, z - 0.14], { thick: 0.03, colors: [0x1c1c1a, 0x1c1c1a], material: shellMat, parentBone: core });
      legs.push({ leg, side: s, i });
    });
  }
  finishJoints(body);

  // 光るおしり（光の強さは、時間でゆっくり明るくなったり暗くなったりする）
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xd8ff7a });
  const tail = new THREE.Mesh(new THREE.IcosahedronGeometry(0.27, 1), glowMat);
  tail.scale.set(1, 0.85, 1.1);
  tail.position.set(0, 0.5, -0.92);
  body.add(tail);
  const halo = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.75, 1),
    new THREE.MeshBasicMaterial({ color: 0xd8ff7a, transparent: true, opacity: 0.2, depthWrite: false })
  );
  halo.position.copy(tail.position);
  body.add(halo);

  const wings = [];
  for (const s of [1, -1]) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.3, s * 1.5, 0.1, -0.2, s * 0.9, 0, -1.2, 0, 0, 0.3, s * 0.9, 0, -1.2, 0, 0, -0.7], 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, wingMat);
    m.position.set(s * 0.12, 0.78, 0);
    body.add(m);
    wings.push({ mesh: m, side: s });
  }
  const offset = rng() * 6;
  const dim = new THREE.Color(0x4a5a2a);
  const bright = new THREE.Color(0xe4ff8a);

  function pose({ time = 0, fly = 0, look: lookAt = 0 }) {
    const t = time + offset;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.1);
    glowMat.color.copy(dim).lerp(bright, pulse);
    halo.material.opacity = 0.06 + 0.22 * pulse;
    halo.scale.setScalar(0.8 + 0.5 * pulse);
    for (const w of wings) w.mesh.rotation.z = w.side * (0.1 + (0.25 + Math.sin(t * 40) * 0.6) * fly);
    body.position.y = fly * Math.sin(t * 4) * 0.12;
    body.rotation.x = -fly * 0.1;
    head.rotation.y = lookAt * 0.4;
    for (const f of feelers) {
      f.a.rotation.x = Math.sin(t * 3.3 + f.side) * 0.15 - fly * 0.2;
      f.b.rotation.x = Math.sin(t * 4.1) * 0.15;
    }
    // 飛ぶときは脚をぶら下げて、ゆらす
    for (const l of legs) {
      const sw = Math.sin(t * 5 + l.i) * 0.15 * fly;
      l.leg.hip.rotation.x = -fly * 0.3 + sw;
      l.leg.knee.rotation.x = fly * 0.4 + sw;
    }
  }

  pose({ time: 0, fly: 0 });
  return { group, pose };
}
