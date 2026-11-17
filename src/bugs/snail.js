// カタツムリの見た目と動き（ゆっくりはう・殻にこもる）
// 目のついた長い角と、短い角を、ゆっくりのばしたり、ゆらしたりする。おどろくと、角から先に引っこめる。
import * as THREE from 'three';
import { bar, blob, makeBone, attachToBone, finishJoints, feeler } from './parts.js';

const SKIN = 0xd6c79a;

export function createSnailModel(rng) {
  const group = new THREE.Group();
  const shellTint = rng() < 0.5 ? [0xb9824a, 0xe9c98c] : [0xa56a3a, 0xd9b074];

  // 殻（大きな玉に、うず巻きの段をつける）
  const shell = makeBone(group, [0, 0, 0]);
  attachToBone(group, shell, blob(0.5, 0.95, 0.95, 0, 1.15, -0.25, shellTint[0], shellTint[1]));
  attachToBone(group, shell, blob(0.56, 0.62, 0.62, 0, 1.2, -0.25, 0x7a4a26, shellTint[0]));
  attachToBone(group, shell, blob(0.6, 0.3, 0.3, 0, 1.22, -0.25, 0x5a3418, 0x7a4a26));

  // やわらかい体（殻にこもるときは、ちぢめて殻の下にかくす）
  const body = makeBone(group, [0, 0, 0]);
  attachToBone(group, body, blob(0.42, 0.26, 1.35, 0, 0.26, 0.25, 0xcbb98a, 0xe6d9ae));
  const neck = [0, 0.4, 1.15];
  const head = makeBone(body, neck);
  attachToBone(group, head, blob(0.3, 0.3, 0.36, 0, 0.5, 1.4, SKIN, 0xeadfb6));
  // 目のついた長い角（2本）と、地面をさぐる短い角（2本）
  const stalks = [];
  for (const s of [1, -1]) {
    const f = feeler(group, head, [s * 0.14, 0.7, 1.55], [s * 0.22, 1.05, 1.7], [s * 0.3, 1.35, 1.85], 0.045, SKIN, { origin: neck });
    attachToBone(group, f.b, blob(0.08, 0.08, 0.08, s * 0.3, 1.4, 1.86, 0x1c1a16));
    stalks.push({ ...f, side: s, long: true });
    const g = feeler(group, head, [s * 0.12, 0.42, 1.7], [s * 0.17, 0.36, 1.86], [s * 0.2, 0.26, 2.0], 0.035, SKIN, { origin: neck });
    stalks.push({ ...g, side: s, long: false });
  }
  finishJoints(group);

  function pose({ time = 0, moving, curl = 0, look: lookAt = 0 }) {
    // curl が 1 に近いほど、殻の中にこもっている
    const out = 1 - curl;
    // はうときは、体が前後にのびちぢみする
    const crawl = moving ? Math.sin(time * 3) : 0;
    body.scale.set(0.5 + 0.5 * out, 0.3 + 0.7 * out, Math.max(0.05, out) * (1 + crawl * 0.06));
    body.position.z = -0.25 * curl;
    shell.position.y = -0.22 * curl + crawl * 0.02;
    shell.rotation.x = -0.12 * curl + crawl * 0.025;
    shell.rotation.z = moving ? Math.sin(time * 1.5) * 0.03 : 0;
    head.rotation.y = lookAt * 0.5 * out;
    head.rotation.x = moving ? Math.sin(time * 1.5) * 0.06 : 0;
    // 角は、こもりはじめると先に引っこむ
    const reach = Math.max(0.05, 1 - curl * 2.5);
    for (const f of stalks) {
      const t = time * (f.long ? 1.3 : 2.6) + f.side * (f.long ? 1 : 2.2);
      f.a.scale.setScalar(reach);
      f.a.rotation.x = Math.sin(t) * (f.long ? 0.16 : 0.25);
      f.a.rotation.z = f.side * Math.sin(t * 0.7 + 1) * 0.14;
      f.b.rotation.x = Math.sin(t * 1.4 + 0.5) * 0.2;
    }
  }

  pose({ time: 0, moving: false, curl: 0 });
  return { group, pose };
}
