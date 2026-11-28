// マップにいる虫の全体管理（出現・更新・近くの虫を探す）
import { mulberry32 } from '../util.js';
import * as THREE from 'three';
import { tint, mergeTinted, lowPolyMaterial } from '../util.js';
import { BUG_TYPES, LAIRS } from './bugTypes.js';
import { Bug } from './bug.js';
import { WORLD } from '../world.js';

// 外側の広場にいる虫（種類, 数）
const FRONTIER = [['pillbug', 3], ['grasshopper', 3], ['butterfly', 2], ['beetle', 2], ['snail', 2], ['ant', 3], ['spider', 1], ['mantis', 1], ['hornet', 1]];
// 外側の広い公園にいる虫（種類, 数）。広さのわりに数をおさえて、遠くの虫は、近づくまで動かさない
const WILDS = [['pillbug', 10], ['grasshopper', 10], ['butterfly', 7], ['beetle', 7], ['snail', 7], ['ant', 10], ['spider', 5], ['mantis', 5], ['hornet', 5], ['firefly', 6]];
const FAR_SLEEP = 330; // 小人から、東西＋南北の距離がこれより遠い野生の虫は、動かさない
const FRONTIER_AVOID = Object.values(LAIRS);

export class Bugs {
  constructor(scene, world) {
    this.guestHero = null; // 通信プレイ：ゲストの小人（いるときだけ）
    this.puppetMode = false; // 通信プレイ（ゲスト側）：虫の動きは、ホストから届いたものを映すだけ
    this.list = [];
    const rng = mulberry32(4242);
    for (const [typeId, def] of Object.entries(BUG_TYPES)) {
      if (def.biome) continue; // バイオームの虫は、あとで（一覧の末尾に）置く
      for (let i = 0; i < def.count; i++) {
        const spot = def.spawn(world, rng, i);
        this.list.push(new Bug(scene, world, typeId, spot.x, spot.z, rng));
      }
    }
    // 広げた外側の地面にも虫を置く。記録は一覧の並び順で保存しているので、かならず末尾に足す
    const farRng = mulberry32(777);
    for (const [typeId, n] of FRONTIER) {
      for (let i = 0; i < n; i++) {
        const spot = world.findSpot(farRng, { margin: 2.5, minR: 60, maxR: WORLD.core - 6, test: (x, z) => !FRONTIER_AVOID.some((l) => Math.hypot(x - l.x, z - l.z) < 14) });
        this.list.push(new Bug(scene, world, typeId, spot.x, spot.z, farRng));
      }
    }
    // バイオーム（南国の花だん）を作ってから、そこにすむ虫を置く。
    // ここまでに置いた虫の場所や並び順を変えないために、この順番にしている（記録は並び順で保存している）
    world.buildBiome();
    const biomeRng = mulberry32(9090);
    for (const [typeId, def] of Object.entries(BUG_TYPES)) {
      if (!def.biome) continue;
      for (let i = 0; i < def.count; i++) {
        const spot = def.spawn(world, biomeRng, i);
        this.list.push(new Bug(scene, world, typeId, spot.x, spot.z, biomeRng));
      }
    }
    // 広げた外側の公園（半径100〜440）にも、虫を置く。記録は一覧の並び順で保存しているので、いちばん最後に足す
    const wildRng = mulberry32(31415);
    for (const [typeId, n] of WILDS) {
      for (let i = 0; i < n; i++) {
        const spot = world.findSpot(wildRng, { margin: 2.5, minR: WORLD.core + 10, maxR: WORLD.radius - 20 });
        this.list.push(new Bug(scene, world, typeId, spot.x, spot.z, wildRng));
      }
    }
    // アリの巣（土の山）。ここからアリが出てくる
    const nest = LAIRS.ant;
    const mound = new THREE.ConeGeometry(3.4, 1.5, 9);
    mound.translate(0, 0.6, 0);
    const hole = new THREE.CylinderGeometry(0.75, 0.75, 0.3, 7);
    hole.translate(0, 1.28, 0);
    const m = new THREE.Mesh(mergeTinted([tint(mound, 0x8a6f4a, 0xb89a6a), tint(hole, 0x2a2018)]), lowPolyMaterial());
    m.position.set(nest.x, world.heightAt(nest.x, nest.z), nest.z);
    m.castShadow = true;
    m.receiveShadow = true;
    scene.add(m);

    // 光る虫（ホタル）が、夜にまわりを照らすための明かり。明かりは1つだけ用意して、小人に近いホタルの所に置く
    this.glow = new THREE.PointLight(0xdfff8a, 0, 22, 1.4);
    scene.add(this.glow);
  }

  /** 光る虫の明かりを動かす。仲間のホタルは明るく、野生のホタルはほんのり光る */
  updateGlow(dt, ctx) {
    const night = !!ctx.env && ctx.env.dark > 0.3;
    let best = null;
    let bestD = 40;
    if (night) {
      for (const b of this.list) {
        if (!b.def.glows || b.dead) continue;
        const d = Math.hypot(b.pos.x - ctx.player.pos.x, b.pos.z - ctx.player.pos.z) - (b.tamed ? 20 : 0);
        if (d < bestD) {
          bestD = d;
          best = b;
        }
      }
    }
    const want = best ? (best.tamed ? 60 : 22) * ctx.env.dark : 0;
    this.glow.intensity += (want - this.glow.intensity) * Math.min(1, dt * 3);
    if (best) this.glow.position.set(best.pos.x, best.pos.y + 1.4, best.pos.z);
  }

  /** いちばん近い虫を返す。距離は「体の表面まで」で測る（大きな虫でも同じ感覚で近づける） */
  nearest(pos, range, filter) {
    let best = null;
    let bestD = range;
    for (const b of this.list) {
      if (b.dead || (filter && !filter(b))) continue;
      const d = Math.hypot(b.pos.x - pos.x, b.pos.z - pos.z) - b.def.radius;
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  /** この虫が、いま気にする小人（通信プレイでは2人いる）。仲間は持ち主、野生の虫は近いほう */
  heroFor(b, main) {
    const guest = this.guestHero;
    if (!guest) return main;
    if (b.tamed) return b.owner === 'guest' ? guest : main;
    const pos = (h) => (h.mount ? h.mount.pos : h.pos);
    const a = pos(main);
    const c = pos(guest);
    return Math.abs(b.pos.x - c.x) + Math.abs(b.pos.z - c.z) < Math.abs(b.pos.x - a.x) + Math.abs(b.pos.z - a.z) ? guest : main;
  }

  update(dt, ctx) {
    const main = ctx.player;
    const guest = this.guestHero;
    for (const b of this.list) {
      if (this.puppetMode) {
        // ゲスト側：ホストから届いた状態を映すだけ
        b.update(dt, ctx);
        continue;
      }
      const hero = this.heroFor(b, main);
      ctx.player = hero;
      // 遠く（霧の向こう）にいる野生の虫は、近づくまで止めておく（広いマップを重くしないため）
      let far = Math.abs(b.pos.x - main.pos.x) + Math.abs(b.pos.z - main.pos.z) > FAR_SLEEP;
      if (far && guest) far = Math.abs(b.pos.x - guest.pos.x) + Math.abs(b.pos.z - guest.pos.z) > FAR_SLEEP;
      if (!b.tamed && !b.mounted && far) { b.farAsleep = true; b.model.group.visible = false; continue; }
      b.farAsleep = false;
      b.update(dt, ctx);
    }
    ctx.player = main;
    if (this.puppetMode) {
      this.updateGlow(dt, ctx);
      return;
    }
    // 虫どうしが重ならないよう、近すぎたら少し離す（乗っている虫は動かさない）
    for (let i = 0; i < this.list.length; i++) {
      for (let j = i + 1; j < this.list.length; j++) {
        const a = this.list[i];
        const b = this.list[j];
        if (a.dead || b.dead) continue;
        const dx = b.pos.x - a.pos.x;
        if (dx > 16 || dx < -16) continue; // 遠いものどうしは調べない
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
    // 1匹が怒ると、まわりの同じ種類の虫も怒って集まる（アリ・スズメバチ）
    for (const a of this.list) {
      if (!a.alarm) continue;
      a.alarm = false;
      const range = a.def.hostile.alert;
      for (const b of this.list) {
        if (b === a || b.typeId !== a.typeId || b.dead || b.tamed || b.isAsleep || b.state === 'chase') continue;
        if (Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) < range) {
          b.state = 'chase';
          b.events.push('aggro');
        }
      }
    }
    // 小人をおそっている敵がいたら、近くの仲間が自分から助けに入る
    for (const h of this.list) {
      if (!h.isEnemy || h.state !== 'chase' || h.alt > 3 || h.isAsleep) continue; // 眠っている（気絶させた）敵は、仲間にしたいので、仲間が攻撃しない
      for (const b of this.list) {
        if (!b.tamed || b.mounted || b.foe || !b.def.combat || b.order === 'stay') continue;
        if (Math.hypot(b.pos.x - h.pos.x, b.pos.z - h.pos.z) < 18) b.foe = h;
      }
    }
    this.updateGlow(dt, ctx);
  }
}
