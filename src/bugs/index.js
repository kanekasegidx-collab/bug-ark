// マップにいる虫の全体管理（出現・更新・近くの虫を探す）
import { mulberry32 } from '../util.js';
import { BUG_TYPES } from './bugTypes.js';
import { Bug } from './bug.js';

export class Bugs {
  constructor(scene, world) {
    this.list = [];
    const rng = mulberry32(4242);
    for (const [typeId, def] of Object.entries(BUG_TYPES)) {
      for (let i = 0; i < def.count; i++) {
        // 1匹目はスタート地点の近くに出して、すぐ出会えるようにする
        const spot = i === 0 ? { x: 10, z: 7 } : world.findSpot(rng, { margin: 2.5, minR: 16, maxR: 52 });
        this.list.push(new Bug(scene, world, typeId, spot.x, spot.z, rng));
      }
    }
  }

  nearest(pos, range, filter) {
    let best = null;
    let bestD = range;
    for (const b of this.list) {
      if (filter && !filter(b)) continue;
      const d = Math.hypot(b.pos.x - pos.x, b.pos.z - pos.z);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  update(dt, ctx) {
    for (const b of this.list) b.update(dt, ctx);
    // 虫どうしが重ならないよう、近すぎたら少し離す（乗っている虫は動かさない）
    for (let i = 0; i < this.list.length; i++) {
      for (let j = i + 1; j < this.list.length; j++) {
        const a = this.list[i];
        const b = this.list[j];
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const min = a.def.radius + b.def.radius;
        const d = Math.hypot(dx, dz);
        if (d >= min || d < 1e-4) continue;
        const push = (min - d) / d;
        const wa = a.mounted ? 0 : b.mounted ? 1 : 0.5;
        const wb = 1 - wa;
        a.pos.x -= dx * push * wa;
        a.pos.z -= dz * push * wa;
        b.pos.x += dx * push * wb;
        b.pos.z += dz * push * wb;
      }
    }
  }
}
