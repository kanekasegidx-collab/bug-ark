// 虫1匹ぶんの動き：野生（うろうろ・おどろく）／仲間（ついてくる）／乗られている
import * as THREE from 'three';
import { damp, angleDamp } from '../util.js';
import { BUG_TYPES } from './bugTypes.js';
import { getTamingMethod } from '../taming/index.js';

export class Bug {
  constructor(scene, world, typeId, x, z, rng) {
    this.typeId = typeId;
    this.def = BUG_TYPES[typeId];
    this.world = world;
    this.rng = rng;
    this.model = this.def.createModel(rng);
    this.pos = new THREE.Vector3(x, world.heightAt(x, z), z);
    this.home = { x, z };
    this.yaw = rng() * Math.PI * 2;

    this.state = 'idle'; // 野生のときの状態：idle（休む）/ walk（歩く）/ curl（丸まる）
    this.timer = 1 + rng() * 3;
    this.target = null;

    this.trust = 0; // 信頼ゲージ（0〜1）
    this.tamed = false;
    this.pendingTame = false;
    this.mounted = false;
    this.following = false;

    this.curl = 0;
    this.eatTimer = 0;
    this.speedNow = 0;
    this.moving = false;
    this.events = []; // 画面側に伝えたい出来事（'startled' / 'tamed'）

    // はじまる前の画面でも正しい場所に見えるよう、最初に位置を合わせておく
    this.model.group.position.copy(this.pos);
    this.model.group.rotation.y = this.yaw;
    scene.add(this.model.group);
  }

  get isCurled() {
    return this.state === 'curl' || this.curl > 0.2;
  }

  get isEating() {
    return this.eatTimer > 0;
  }

  /** 信頼ゲージを「あと何回」で数えるための値 */
  get trustSteps() {
    const total = this.def.taming.amount;
    return { done: Math.round(this.trust * total), total };
  }

  startEating() {
    this.eatTimer = 2.0;
    this.state = 'idle';
    this.timer = 2.5;
  }

  addTrust(amount) {
    if (this.tamed) return;
    this.trust = Math.min(1, this.trust + amount);
    if (this.trust >= 0.999) this.pendingTame = true;
  }

  setMounted(on) {
    this.mounted = on;
    this.speedNow = 0;
    this.following = false;
  }

  /** 乗っている小人の入力で動く。向きを変えながら前へ進むので、生き物らしい曲がり方になる。 */
  drive(dt, dx, dz, active) {
    const wading = this.world.heightAt(this.pos.x, this.pos.z) < this.world.waterY - 0.05;
    const target = active ? this.def.mountSpeed * (wading ? 0.7 : 1) : 0;
    this.speedNow = damp(this.speedNow, target, 5, dt);
    if (active) this.yaw = angleDamp(this.yaw, Math.atan2(dx, dz), 6.5, dt);
    this.pos.x += Math.sin(this.yaw) * this.speedNow * dt;
    this.pos.z += Math.cos(this.yaw) * this.speedNow * dt;
    this.world.resolve(this.pos, this.def.radius * 0.85);
    this.moving = this.speedNow > 0.4;
  }

  moveToward(tx, tz, speed, dt) {
    const dx = tx - this.pos.x;
    const dz = tz - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) return;
    this.yaw = angleDamp(this.yaw, Math.atan2(dx, dz), 6, dt);
    const step = Math.min(d, speed * dt);
    this.pos.x += (dx / d) * step;
    this.pos.z += (dz / d) * step;
    this.world.resolve(this.pos, this.def.radius * 0.85);
    this.moving = true;
    this.speedNow = speed;
  }

  updateWild(dt, ctx) {
    const pl = ctx.player;
    const dx = pl.pos.x - this.pos.x;
    const dz = pl.pos.z - this.pos.z;
    const d = Math.hypot(dx, dz);

    if (this.state === 'curl') {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'idle';
        this.timer = 1.2;
      }
      return;
    }
    // 走って近づかれたり、近くに飛び降りられたりすると、おどろいて丸くなる
    if (this.def.curlsWhenScared && !this.isEating && d < 4.6 && (pl.hSpeed > 5.6 || (pl.landed && d < 3.6))) {
      this.state = 'curl';
      this.timer = 3.2;
      this.events.push('startled');
      return;
    }
    if (this.isEating) return;

    // 好物を持った小人が近くにいると、気になって寄ってくる
    const food = this.def.taming.food;
    if (food && d < 6.5 && ctx.inventory.count(food) > 0) {
      if (d > 2.5) this.moveToward(pl.pos.x, pl.pos.z, 0.7, dt);
      else this.yaw = angleDamp(this.yaw, Math.atan2(dx, dz), 5, dt);
      this.state = 'idle';
      this.timer = 1;
      return;
    }

    // ふだんは、すみかの近くをうろうろする
    if (this.state === 'idle') {
      this.timer -= dt;
      if (this.timer <= 0) {
        for (let i = 0; i < 8; i++) {
          const a = this.rng() * Math.PI * 2;
          const r = 2 + this.rng() * 6;
          const tx = this.home.x + Math.cos(a) * r;
          const tz = this.home.z + Math.sin(a) * r;
          if (this.world.isFree(tx, tz, 1.2) && !this.world.inPuddle(tx, tz, 2)) {
            this.target = { x: tx, z: tz };
            this.state = 'walk';
            this.timer = 12;
            break;
          }
        }
        if (this.state === 'idle') this.timer = 1;
      }
    } else if (this.state === 'walk') {
      this.timer -= dt;
      this.moveToward(this.target.x, this.target.z, this.def.wanderSpeed, dt);
      if (this.timer <= 0 || Math.hypot(this.target.x - this.pos.x, this.target.z - this.pos.z) < 0.4) {
        this.state = 'idle';
        this.timer = 1.5 + this.rng() * 3.5;
      }
    }
  }

  updateFollow(dt, ctx) {
    const pl = ctx.player;
    const dx = pl.pos.x - this.pos.x;
    const dz = pl.pos.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 32) {
      // はぐれたら、小人の近くに追いつく
      this.pos.x = pl.pos.x - Math.sin(pl.yaw) * 3;
      this.pos.z = pl.pos.z - Math.cos(pl.yaw) * 3;
      this.world.resolve(this.pos, this.def.radius);
      return;
    }
    if (this.isEating) return;
    if (d > 3.8) this.following = true;
    if (d < 2.7) this.following = false;
    if (this.following) {
      const speed = Math.min(this.def.followSpeed, Math.max(1.5, (d - 2.2) * 2.6));
      this.moveToward(pl.pos.x, pl.pos.z, speed, dt);
    }
  }

  update(dt, ctx) {
    if (!this.mounted) {
      this.moving = false;
      this.speedNow = 0;
      if (this.tamed) this.updateFollow(dt, ctx);
      else {
        this.updateWild(dt, ctx);
        getTamingMethod(this.def).update(this, dt, ctx);
      }
    }
    if (this.eatTimer > 0) {
      this.eatTimer -= dt;
      if (this.eatTimer <= 0 && this.pendingTame) {
        this.pendingTame = false;
        this.tamed = true;
        this.state = 'idle';
        this.events.push('tamed');
      }
    }
    this.curl = damp(this.curl, this.state === 'curl' && !this.tamed ? 1 : 0, 9, dt);
    this.pos.y = this.world.heightAt(this.pos.x, this.pos.z);
    const g = this.model.group;
    g.position.copy(this.pos);
    g.rotation.y = this.yaw;
    this.model.pose({ curl: this.curl, time: ctx.time + this.home.x, moving: this.moving, eating: this.isEating });
  }
}
