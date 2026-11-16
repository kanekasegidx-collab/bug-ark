// 道具（石を投げる・棒でたたく・胞子袋を投げる）と、飛んでいく物・眠りの煙
import * as THREE from 'three';
import { itemGeometry } from './items.js';
import { lowPolyMaterial } from './util.js';
import { getTamingMethod } from './taming/index.js';
import { HIT_DAMAGE } from './attacks.js';

/**
 * 道具の一覧。数字キーで選び、Qキーか左クリックで使う。
 *   kind: 'throw'（投げる）/ 'melee'（近くをたたく）
 *   burst: 当たった場所から広がる範囲（胞子袋の煙）
 */
export const TOOLS = {
  pebble: { key: 'Digit1', keyLabel: '1', kind: 'throw', verb: '投げる' },
  stick: { key: 'Digit2', keyLabel: '2', kind: 'melee', verb: 'ふる', power: 2, reach: 1.8 },
  sporeBag: { key: 'Digit3', keyLabel: '3', kind: 'throw', verb: '投げる', burst: 3.4 },
  trap: { key: 'Digit4', keyLabel: '4', kind: 'place', verb: 'しかける' },
};
export const TOOL_ORDER = ['pebble', 'stick', 'sporeBag', 'trap'];
export { HIT_DAMAGE }; // 攻撃ごとのダメージは src/attacks.js にある
/** 何も持っていないときは、素手で殴る（棒より弱く、届く距離も短い） */
export const PUNCH = { kind: 'melee', verb: '殴る', power: 1, reach: 1.5 };

const GRAVITY = 18;
const THROW_SPEED = 14;
const AIM_RANGE = 18; // この距離までの虫には、ねらいを自動で合わせる
const AIM_ANGLE = 0.5; // 正面からこの角度（ラジアン）までの虫が対象

const shotMat = lowPolyMaterial();
const puffGeo = new THREE.IcosahedronGeometry(1, 1);

export class Tools {
  constructor(scene, world, pickups, harvest) {
    this.scene = scene;
    this.world = world;
    this.pickups = pickups;
    this.harvest = harvest;
    this.ramCooldown = 0; // 転がってぶつかる攻撃の、次に当てられるまでの時間
    this.equipped = null; // いま手に持っている道具
    this.cooldown = 0;
    this.shots = []; // 飛んでいる物
    this.puffs = []; // 眠りの煙
    this.events = []; // 画面側に伝えたい出来事
  }

  /** ホイールで、手に持つ物を順に切りかえる（素手 → 持っている道具 → … → 素手）。dir は +1 か -1 */
  cycle(dir, inventory) {
    const slots = [null, ...TOOL_ORDER.filter((id) => inventory.count(id) > 0)];
    const i = Math.max(0, slots.indexOf(this.equipped));
    this.equipped = slots[(i + dir + slots.length) % slots.length];
    this.events.push({ type: 'cycled', id: this.equipped });
  }

  /** 道具を選ぶ。同じものをもう一度選ぶと、しまう。 */
  select(id, inventory) {
    if (this.equipped === id) this.equipped = null;
    else if (inventory.count(id) > 0) this.equipped = id;
    else this.events.push({ type: 'empty', id });
  }

  /** ねらえる虫を探す（まだ仲間でなく、起きていて、正面の近くにいるもの） */
  findAim(ctx, fx, fz, toolId) {
    const pl = ctx.player;
    let best = null;
    let bestScore = AIM_ANGLE;
    for (const b of ctx.bugs.list) {
      if (b.tamed || b.dead || (b.isAsleep && toolId !== 'sporeBag')) continue; // 眠っている虫には、胞子袋（眠りを長引かせる）だけをねらう
      const dx = b.pos.x - pl.pos.x;
      const dz = b.pos.z - pl.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > AIM_RANGE || d < 0.5) continue;
      // 高さもふくめた角度で比べる（頭の上を高く飛んでいる虫に、ねらいを取られないようにする）
      const dy = b.pos.y + b.def.hitHeight - (pl.pos.y + 1.0);
      const angle = Math.acos(Math.min(1, Math.max(-1, (dx * fx + dz * fz) / Math.hypot(d, dy))));
      if (angle < bestScore) {
        bestScore = angle;
        best = b;
      }
    }
    return best;
  }

  /** (x,z) から (fx,fz) の向きで、いちばん近い「まだ仲間でない虫」を探す。reach は体の表面からの距離 */
  bugInFront(ctx, x, z, fx, fz, reach, except = null) {
    let hit = null;
    let hitD = Infinity;
    for (const b of ctx.bugs.list) {
      if (b.tamed || b.dead || b === except) continue;
      const dx = b.pos.x - x;
      const dz = b.pos.z - z;
      const d = Math.hypot(dx, dz);
      if (d > b.def.radius + reach || d < 1e-3) continue;
      if ((dx * fx + dz * fz) / d < 0.25) continue;
      if (d < hitD) {
        hitD = d;
        hit = b;
      }
    }
    return hit;
  }

  /** 虫を少し押しのける */
  shove(bug, dirX, dirZ, amount) {
    bug.pos.x += dirX * amount;
    bug.pos.z += dirZ * amount;
    this.world.resolve(bug.pos, bug.def.radius);
  }

  /**
   * 道具を使う。乗っているときは虫の攻撃、何も持っていないときは素手で殴る。
   * camYaw はカメラの向き（正面に向かって使う）。
   */
  use(ctx, camYaw) {
    const pl = ctx.player;
    if (this.cooldown > 0) return;
    if (pl.isMounted) {
      this.mountAttack(ctx);
      return;
    }
    let id = this.equipped;
    if (id && ctx.inventory.count(id) <= 0) {
      this.equipped = null;
      id = null;
    }
    let fx = -Math.sin(camYaw);
    let fz = -Math.cos(camYaw);
    const tool = id ? TOOLS[id] : PUNCH;

    if (tool.kind === 'place') {
      // 罠などを、正面の地面にしかける（しかけた物は、Eキーで拾い直せる）
      const x = pl.pos.x + fx * 1.7;
      const z = pl.pos.z + fz * 1.7;
      if (!this.world.isFree(x, z, 0.6) || this.world.inPuddle(x, z, 0.5)) {
        this.events.push({ type: 'blocked' });
        return;
      }
      this.cooldown = 0.5;
      ctx.inventory.remove(id, 1);
      if (ctx.inventory.count(id) <= 0) this.equipped = null;
      pl.swing(fx, fz);
      this.pickups.drop(id, x, z);
      this.events.push({ type: 'placed', id });
      return;
    }

    if (tool.kind === 'melee') {
      this.cooldown = id ? 0.55 : 0.42;
      pl.swing(fx, fz);
      this.events.push({ type: 'swing' });
      // 正面の近くにいる虫をたたく。虫がいなければ、木やキノコを殴る
      const hit = this.bugInFront(ctx, pl.pos.x, pl.pos.z, fx, fz, tool.reach);
      if (hit) this.applyHit(hit, id || 'punch', ctx);
      else this.harvest.strike(pl.pos.x, pl.pos.z, fx, fz, tool.reach, tool.power, ctx);
      return;
    }

    // 投げる
    this.cooldown = 0.45;
    ctx.inventory.remove(id, 1);
    if (ctx.inventory.count(id) <= 0) this.equipped = null;
    const aim = this.findAim(ctx, fx, fz, id);
    const start = new THREE.Vector3(pl.pos.x, pl.pos.y + 1.0, pl.pos.z);
    const vel = new THREE.Vector3();
    if (aim) {
      const dx = aim.pos.x - start.x;
      const dz = aim.pos.z - start.z;
      const d = Math.max(0.5, Math.hypot(dx, dz));
      const dy = aim.pos.y + aim.def.hitHeight - start.y;
      const t = d / THROW_SPEED;
      fx = dx / d;
      fz = dz / d;
      vel.set(fx * THROW_SPEED, (dy + 0.5 * GRAVITY * t * t) / t, fz * THROW_SPEED);
    } else {
      vel.set(fx * THROW_SPEED * 0.9, 4.4, fz * THROW_SPEED * 0.9);
    }
    start.x += fx * 0.45;
    start.z += fz * 0.45;
    pl.swing(fx, fz);
    const mesh = new THREE.Mesh(itemGeometry(id), shotMat);
    mesh.castShadow = true;
    mesh.position.copy(start);
    this.scene.add(mesh);
    this.shots.push({ id, mesh, pos: start, vel, life: 4 });
    this.events.push({ type: 'throw', id });
  }

  /** 乗っている虫の攻撃（ツノでつき上げる・鎌・牙など）。虫ごとの設定は bugTypes.js の attack にある。 */
  mountAttack(ctx) {
    const bug = ctx.player.mount;
    const atk = bug && bug.def.attack;
    if (!atk || bug.cling) return;
    this.cooldown = atk.cooldown;
    bug.attackT = 1; // 攻撃の動きを始める
    this.events.push({ type: 'horn' });
    const fx = Math.sin(bug.yaw);
    const fz = Math.cos(bug.yaw);
    const reach = bug.def.radius + atk.reach;
    let hitAny = false;
    for (const b of ctx.bugs.list) {
      if (b.tamed || b.dead || b === bug) continue;
      const dx = b.pos.x - bug.pos.x;
      const dz = b.pos.z - bug.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > reach + b.def.radius || d < 1e-3 || (dx * fx + dz * fz) / d < 0.3) continue;
      // 高さがはなれすぎている相手（空高く飛んでいるとき、地上の相手）には届かない
      if (Math.abs(b.pos.y + b.def.hitHeight - (bug.pos.y + bug.def.hitHeight)) > 2.6 + (b.def.radius + bug.def.radius) * 0.5) continue; // 大きな虫は、地面の小さな虫にも届く
      this.applyHit(b, atk.id, ctx);
      this.shove(b, dx / d, dz / d, 1.6);
      hitAny = true;
    }
    if (!hitAny && bug.alt < 1.5) this.harvest.strike(bug.pos.x, bug.pos.z, fx, fz, reach, atk.power, ctx);
  }

  /** 転がっている虫が、何かにぶつかったときの攻撃 */
  updateRam(dt, ctx) {
    this.ramCooldown = Math.max(0, this.ramCooldown - dt);
    const bug = ctx.player.mount;
    if (!bug || !bug.rolling || this.ramCooldown > 0) return;
    const ram = bug.def.ability.ram;
    if (!ram || bug.speedNow < ram.minSpeed) return;
    const fx = Math.sin(bug.yaw);
    const fz = Math.cos(bug.yaw);
    let hit = false;
    for (const b of ctx.bugs.list) {
      if (b.tamed || b.dead || b === bug) continue;
      const dx = b.pos.x - bug.pos.x;
      const dz = b.pos.z - bug.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > bug.def.radius + b.def.radius + 0.35 || d < 1e-3 || (dx * fx + dz * fz) / d < 0.2) continue;
      this.applyHit(b, ram.id, ctx);
      this.shove(b, dx / d, dz / d, 1.2);
      hit = true;
    }
    if (!hit) {
      const node = this.harvest.touching(bug.pos.x, bug.pos.z, bug.def.radius * 0.85);
      if (node && (node.x - bug.pos.x) * fx + (node.z - bug.pos.z) * fz > 0) {
        this.harvest.hit(node, ram.power, bug.pos.x, bug.pos.z, ctx);
        hit = true;
      }
    }
    if (hit) {
      // ぶつかった反動で、少しはね返る
      this.ramCooldown = 0.7;
      bug.speedNow = -bug.speedNow * 0.35;
      this.events.push({ type: 'ram' });
    }
  }

  /**
   * 虫に攻撃が当たる。先に「気絶・おどろき・逃げる」などの反応（飼いならし方式ごと）を決めてから、ダメージを与える。
   * この順番なので、気絶させた一撃では、倒してしまわない。
   */
  applyHit(bug, toolId, ctx) {
    const from = ctx.player.mount || ctx.player;
    const wasAsleep = bug.isAsleep;
    getTamingMethod(bug.def).onHit(bug, toolId, ctx);
    const by = ctx.player.mount || null; // 乗っている虫の攻撃なら、その虫が経験値をもらう
    bug.takeDamage((HIT_DAMAGE[toolId] ?? 1) * (by ? by.dmgMult : 1), from.pos.x, from.pos.z, !wasAsleep && bug.isAsleep, by);
    this.events.push({ type: 'hit', bug, id: toolId });
  }

  /** 飛んでいた物が、虫か地面に当たったとき */
  land(shot, bug, ctx) {
    const burst = TOOLS[shot.id].burst;
    if (burst) {
      // 胞子袋：その場に煙が広がり、範囲内の虫すべてに効く
      for (const b of ctx.bugs.list) {
        if (b.tamed || b.dead) continue;
        if (Math.abs(b.pos.y + b.def.hitHeight - shot.pos.y) > burst + 1.5) continue; // 煙は、高く飛んでいる虫には届かない
        if (Math.hypot(b.pos.x - shot.pos.x, b.pos.z - shot.pos.z) < burst + b.def.radius) this.applyHit(b, shot.id, ctx);
      }
      this.addPuff(shot.pos, burst);
      this.events.push({ type: 'puff' });
    } else if (bug) {
      this.applyHit(bug, shot.id, ctx);
    } else if (this.world.isFree(shot.pos.x, shot.pos.z, 0.3)) {
      // 外れた石は、その場に落ちる（拾い直せる）
      this.pickups.drop(shot.id, shot.pos.x, shot.pos.z);
    }
    this.scene.remove(shot.mesh);
  }

  addPuff(pos, radius) {
    for (let i = 0; i < 7; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: i % 2 ? 0xd9c2f0 : 0xb99be0, transparent: true, opacity: 0.5, depthWrite: false });
      const mesh = new THREE.Mesh(puffGeo, mat);
      const a = (i / 7) * Math.PI * 2;
      const r = i === 0 ? 0 : radius * 0.45;
      mesh.position.set(pos.x + Math.cos(a) * r, pos.y + 0.6 + (i % 3) * 0.35, pos.z + Math.sin(a) * r);
      this.scene.add(mesh);
      this.puffs.push({ mesh, mat, age: 0, life: 1.9 + (i % 3) * 0.25, size: radius * (0.42 + (i % 3) * 0.1) });
    }
  }

  update(dt, ctx) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.updateRam(dt, ctx);

    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      s.vel.y -= GRAVITY * dt;
      s.pos.addScaledVector(s.vel, dt);
      s.life -= dt;
      s.mesh.position.copy(s.pos);
      s.mesh.rotation.x += dt * 9;
      s.mesh.rotation.z += dt * 6;
      let hitBug = null;
      for (const b of ctx.bugs.list) {
        if (b.tamed || b.dead) continue;
        const dx = b.pos.x - s.pos.x;
        const dy = b.pos.y + b.def.hitHeight - s.pos.y;
        const dz = b.pos.z - s.pos.z;
        const reach = b.def.radius * 0.9 + 0.25;
        if (dx * dx + dy * dy + dz * dz < reach * reach) {
          hitBug = b;
          break;
        }
      }
      const ground = this.world.heightAt(s.pos.x, s.pos.z);
      if (hitBug || s.pos.y <= ground + 0.05 || s.life <= 0) {
        if (s.pos.y < ground) s.pos.y = ground;
        this.land(s, hitBug, ctx);
        this.shots.splice(i, 1);
      }
    }

    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) {
        this.scene.remove(p.mesh);
        p.mat.dispose();
        this.puffs.splice(i, 1);
        continue;
      }
      p.mesh.scale.setScalar(p.size * (0.35 + 0.65 * Math.sqrt(t)));
      p.mesh.position.y += dt * 0.5;
      p.mat.opacity = 0.5 * (1 - t) * (1 - t);
    }
  }
}
