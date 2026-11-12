// 虫1匹ぶんの動き：野生（うろうろ・おどろく・怒る・気絶）／仲間（ついてくる・待つ）／乗られている
import * as THREE from 'three';
import { damp, angleDamp } from '../util.js';
import { BUG_TYPES } from './bugTypes.js';
import { ABILITIES } from './abilities.js';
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

    // 野生のときの状態：idle（休む）/ walk（歩く）/ curl（丸まる）/ charge（怒って突進）
    this.state = 'idle';
    this.timer = 1 + rng() * 3;
    this.target = null;

    this.trust = 0; // 信頼ゲージ（0〜1）
    this.tamed = false;
    this.pendingTame = false;
    this.mounted = false;
    this.following = false;
    this.order = 'follow'; // 仲間への指示：follow（ついてくる）/ stay（その場で待つ）

    this.stun = 0; // 気絶ゲージ（0〜1。気絶方式の虫だけが使う）
    this.sleepTimer = 0; // 気絶している残り時間

    this.alt = 0; // 地面からの高さ（飛べる虫だけが使う）
    this.altVel = 0;
    this.fly = 0; // 飛んでいる見た目の度合い（0〜1）
    this.rolling = false; // 丸まって転がっているか
    this.rollAngle = 0;

    this.curl = 0;
    this.eatTimer = 0;
    this.speedNow = 0;
    this.moving = false;
    // 画面側に伝えたい出来事（'startled' / 'tamed' / 'angry' / 'rammed' / 'knockedOut' / 'woke'）
    this.events = [];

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

  get isAsleep() {
    return this.sleepTimer > 0;
  }

  get ability() {
    return this.def.ability ? ABILITIES[this.def.ability.id] : null;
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

  /** おどろいて丸くなる（丸くなれる虫だけ） */
  startle(seconds = 3.2) {
    if (!this.def.curlsWhenScared || this.tamed || this.isEating || this.state === 'curl') return;
    this.state = 'curl';
    this.timer = seconds;
    this.events.push('startled');
  }

  /** 怒って小人に突進する（突進する虫だけ） */
  provoke() {
    if (!this.def.chargesWhenHit || this.tamed) return;
    this.state = 'charge';
    this.timer = 2.8;
    this.events.push('angry');
  }

  setOrder(order) {
    this.order = order;
    this.following = false;
  }

  setMounted(on) {
    this.mounted = on;
    this.speedNow = 0;
    this.following = false;
    if (!on) {
      this.rolling = false;
      this.rollAngle = 0;
    }
  }

  /** 乗っている小人の入力で動く。向きを変えながら前へ進むので、生き物らしい曲がり方になる。 */
  drive(dt, dx, dz, active, input) {
    const wading = this.alt < 0.3 && this.world.heightAt(this.pos.x, this.pos.z) < this.world.waterY - 0.05;
    let speed = this.def.mountSpeed;
    let turn = 6.5;
    let minR = 0;
    const ability = this.ability;
    if (ability) {
      const change = ability.control(this, dt, input, { active, wading });
      if (change) {
        speed = change.speed ?? speed;
        turn = change.turn ?? turn;
        minR = change.minR ?? 0;
      }
    }
    const target = active ? speed * (wading ? 0.7 : 1) : 0;
    this.speedNow = damp(this.speedNow, target, 5, dt);
    if (active) this.yaw = angleDamp(this.yaw, Math.atan2(dx, dz), turn, dt);
    this.pos.x += Math.sin(this.yaw) * this.speedNow * dt;
    this.pos.z += Math.cos(this.yaw) * this.speedNow * dt;
    this.world.resolve(this.pos, this.def.radius * 0.85, minR);
    this.moving = this.speedNow > 0.4;
    if (this.rolling) this.rollAngle += (this.speedNow * dt) / this.def.ability.ballRadius;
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
    if (this.isAsleep) return; // 気絶している間は動かない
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
    if (this.state === 'charge') {
      // 怒って突進。ぶつかると小人をはじき飛ばす（けがはしない）
      this.timer -= dt;
      this.moveToward(pl.pos.x, pl.pos.z, this.def.chargeSpeed, dt);
      const reach = this.def.radius + 0.75;
      if (!pl.isMounted && d < reach && pl.pos.y - this.pos.y < 2.4) {
        const k = d > 1e-3 ? 1 / d : 0;
        pl.knock(dx * k, dz * k, 10);
        this.events.push('rammed');
        this.state = 'idle';
        this.timer = 2.6;
      } else if (this.timer <= 0 || d > 24 || pl.isMounted) {
        this.state = 'idle';
        this.timer = 1.5;
      }
      return;
    }
    // 走って近づかれたり、近くに飛び降りられたりすると、おどろいて丸くなる
    if (this.def.curlsWhenScared && !this.isEating && d < 4.6 && (pl.hSpeed > 5.6 || (pl.landed && d < 3.6))) {
      this.startle();
      return;
    }
    if (this.isEating) return;

    // 好物を持った小人が近くにいると、気になって寄ってくる
    const food = this.def.taming.food;
    if (this.def.approachesFood && food && d < 6.5 && ctx.inventory.count(food) > 0) {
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
          if (this.world.isFree(tx, tz, this.def.radius + 0.3) && !this.world.inPuddle(tx, tz, 2)) {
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

  updateTamed(dt, ctx) {
    const pl = ctx.player;
    const dx = pl.pos.x - this.pos.x;
    const dz = pl.pos.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (this.isEating) return;
    if (this.order === 'stay') {
      // 待機：その場から動かない。小人が近くに来たら、そちらを向く
      if (d < 5) this.yaw = angleDamp(this.yaw, Math.atan2(dx, dz), 2.5, dt);
      return;
    }
    if (d > 34) {
      // はぐれたら、小人の近くに追いつく
      this.pos.x = pl.pos.x - Math.sin(pl.yaw) * (2 + this.def.radius);
      this.pos.z = pl.pos.z - Math.cos(pl.yaw) * (2 + this.def.radius);
      this.world.resolve(this.pos, this.def.radius);
      return;
    }
    const near = 1.75 + this.def.radius;
    if (d > near + 1.1) this.following = true;
    if (d < near) this.following = false;
    if (this.following) {
      const speed = Math.min(this.def.followSpeed, Math.max(1.5, (d - near + 0.5) * 2.6));
      this.moveToward(pl.pos.x, pl.pos.z, speed, dt);
    }
  }

  update(dt, ctx) {
    if (!this.mounted) {
      this.moving = false;
      this.speedNow = 0;
      if (this.tamed) this.updateTamed(dt, ctx);
      else {
        this.updateWild(dt, ctx);
        getTamingMethod(this.def).update(this, dt, ctx);
      }
      // 乗っていないときに浮いていたら、ゆっくり地面に降りる
      if (this.alt > 0) {
        this.altVel = damp(this.altVel, -5, 3, dt);
        this.alt = Math.max(0, this.alt + this.altVel * dt);
      }
    }
    if (this.eatTimer > 0) {
      this.eatTimer -= dt;
      if (this.eatTimer <= 0 && this.pendingTame) {
        this.pendingTame = false;
        this.tamed = true;
        this.state = 'idle';
        this.stun = 0;
        this.sleepTimer = 0;
        this.order = 'follow';
        this.events.push('tamed');
      }
    }
    const curled = (this.state === 'curl' && !this.tamed) || this.rolling;
    this.curl = damp(this.curl, curled ? 1 : 0, 9, dt);
    this.fly = damp(this.fly, this.alt > 0.15 ? 1 : 0, 7, dt);
    this.pos.y = this.world.heightAt(this.pos.x, this.pos.z) + this.alt;
    const g = this.model.group;
    g.position.copy(this.pos);
    g.rotation.y = this.yaw;
    this.model.pose({
      curl: this.curl,
      time: ctx.time + this.home.x,
      moving: this.moving,
      eating: this.isEating,
      asleep: this.isAsleep,
      fly: this.fly,
      roll: this.rolling ? this.rollAngle : 0,
      charging: this.state === 'charge' && !this.tamed,
    });
  }
}
