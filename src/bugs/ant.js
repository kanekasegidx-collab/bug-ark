// アリの見た目と動き（敵。歩く・かみつく）
import * as THREE from 'three';
import { mergeTinted } from '../util.js';
import { bar, blob, mesh, jointLeg, stepLeg, restLeg } from './parts.js';

const BLACK = 0x1c1917;
const SHINE = 0x3a332e;

export function createAntModel() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const fixed = [
    blob(0.4, 0.36, 0.52, 0, 0.62, -0.72, BLACK, SHINE),
    blob(0.22, 0.22, 0.4, 0, 0.58, -0.02, BLACK, SHINE),
    blob(0.3, 0.27, 0.3, 0, 0.66, 0.58, BLACK, SHINE),
    // 大あご・触角
    bar([0.12, 0.58, 0.8], [0.06, 0.5, 1.12], 0.05, 0x4a2a1a, 0x4a2a1a),
    bar([-0.12, 0.58, 0.8], [-0.06, 0.5, 1.12], 0.05, 0x4a2a1a, 0x4a2a1a),
    bar([0.14, 0.82, 0.72], [0.42, 1.12, 1.15], 0.028, BLACK, BLACK),
    bar([-0.14, 0.82, 0.72], [-0.42, 1.12, 1.15], 0.028, BLACK, BLACK),
  ];
  body.add(mesh(mergeTinted(fixed)));

  const legs = [];
  [0.25, 0, -0.25].forEach((z, i) => {
    for (const s of [1, -1]) {
      const knee = [s * 0.5, 0.28, (i - 1) * -0.18];
      const foot = [s * 0.85, -0.5, (i - 1) * -0.4];
      const root = [s * 0.15, 0.5, z];
      const leg = jointLeg(body, root, [root[0] + knee[0], root[1] + knee[1], root[2] + knee[2]], [root[0] + foot[0], root[1] + foot[1], root[2] + foot[2]], { thick: 0.05, colors: [BLACK, BLACK] });
      legs.push({ leg, side: s, phase: (i % 2 === 0 ? 0 : Math.PI) + (s > 0 ? 0 : Math.PI) });
    }
  });

  function pose({ time, moving, attack = 0, asleep }) {
    for (const l of legs) {
      if (moving) stepLeg(l.leg, l.side, time * 22 + l.phase, { swing: 0.45, lift: 0.5, flex: 0.8 });
      else restLeg(l.leg);
    }
    body.position.z = attack * 0.45; // かみつくときは、前に飛び出す
    body.position.y = asleep ? -0.18 : 0;
    body.rotation.x = attack * 0.2;
  }

  pose({ time: 0, moving: false });
  return { group, pose };
}
