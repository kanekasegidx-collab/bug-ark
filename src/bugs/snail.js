// カタツムリの見た目と動き（ゆっくりはう・殻にこもる）
import * as THREE from 'three';
import { mergeTinted } from '../util.js';
import { bar, blob, mesh } from './parts.js';

export function createSnailModel(rng) {
  const group = new THREE.Group();
  const shellTint = rng() < 0.5 ? [0xb9824a, 0xe9c98c] : [0xa56a3a, 0xd9b074];

  // 殻（大きな玉に、うず巻きの段をつける）
  const shell = mesh(
    mergeTinted([
      blob(0.5, 0.95, 0.95, 0, 1.15, -0.25, shellTint[0], shellTint[1]),
      blob(0.56, 0.62, 0.62, 0, 1.2, -0.25, 0x7a4a26, shellTint[0]),
      blob(0.6, 0.3, 0.3, 0, 1.22, -0.25, 0x5a3418, 0x7a4a26),
    ])
  );
  group.add(shell);

  // やわらかい体（殻にこもるときは、ちぢめて殻の下にかくす）
  const body = new THREE.Group();
  body.add(
    mesh(
      mergeTinted([
        blob(0.42, 0.26, 1.35, 0, 0.26, 0.25, 0xcbb98a, 0xe6d9ae),
        blob(0.3, 0.3, 0.36, 0, 0.5, 1.4, 0xd6c79a, 0xeadfb6),
        // 目のついた角
        bar([0.14, 0.7, 1.55], [0.3, 1.35, 1.85], 0.045, 0xd6c79a, 0xd6c79a),
        bar([-0.14, 0.7, 1.55], [-0.3, 1.35, 1.85], 0.045, 0xd6c79a, 0xd6c79a),
        blob(0.08, 0.08, 0.08, 0.3, 1.4, 1.86, 0x1c1a16),
        blob(0.08, 0.08, 0.08, -0.3, 1.4, 1.86, 0x1c1a16),
      ])
    )
  );
  group.add(body);

  function pose({ time, moving, curl = 0 }) {
    // curl が 1 に近いほど、殻の中にこもっている
    const out = 1 - curl;
    body.scale.set(0.5 + 0.5 * out, 0.3 + 0.7 * out, Math.max(0.05, out) * (moving ? 1 + Math.sin(time * 3) * 0.06 : 1));
    body.position.z = -0.25 * curl;
    shell.position.y = -0.22 * curl + (moving ? Math.sin(time * 3) * 0.02 : 0);
    shell.rotation.x = -0.12 * curl;
  }

  pose({ time: 0, moving: false, curl: 0 });
  return { group, pose };
}
