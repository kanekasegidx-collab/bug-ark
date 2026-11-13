// 虫1匹ぶんの動き：野生（うろうろ・おどろく・怒る・気絶）／仲間（ついてくる・待つ）／乗られている
import * as THREE from 'three';
import { damp, angleDamp } from '../util.js';
import { trunkSurface } from '../world.js';
import { BUG_TYPES } from './bugTypes.js';
import { ABILITIES } from './abilities.js';
import { getTamingMethod } from '../taming/index.js';

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();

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
    this.attackT = 0; // 攻撃の動きの残り（1→0）
    this.pushT = 0; // 幹を押しつづけている時間（地面から幹につかまるときに使う）

    // 罠方式・根気方式で使う情報
    this.trapTimer = 0; // 罠にかかっている残り時間
    this.trapItem = null; // かかっている罠
    this.lure = null; // さそわれて向かっている罠
    this.calming = false; // 小人がじっと待っていて、警戒をといている途中か
    this.fleeFrom = { x: 0, z: 0 };

    // 敵だけが使う情報
    this.hp = this.def.hostile ? this.def.hostile.hp : 0; // 体力
    this.dead = false; // 倒されて、いなくなっているか
    this.respawnT = 0; // また出てくるまでの残り時間
    this.biteCooldown = 0;
    this.pounceT = 0; // とびかかっている残り時間
    this.pounceCooldown = 0;
    if (this.def.hostile && this.def.hostile.flies) this.alt = this.def.hostile.cruise; // 空を飛ぶ敵は、最初から浮いている

    // 仲間になってから使う情報
    this.dodge = rng() < 0.5 ? 1 : -1; // 障害物をよける向き
    this.stuckT = 0;
    this.foe = null; // いま戦っている敵
    this.foeCooldown = 0;
    this.shelled = false; // 殻にこもっているか

    // 夜にだけ出る虫は、昼の間はかくれている
    this.dayHidden = false;
    if (this.def.nightOnly) {
      this.dead = true;
      this.dayHidden = true;
      this.model.group.visible = false;
    }
    // 木の幹につかまっているときの情報（a＝幹のまわりの位置、y＝高さ、phi＝頭の向き）。つかまっていなければ null
    this.cling = null;
    this.clingN = new THREE.Vector3(); // 幹から外へ向かう向き
    this.clingDir = new THREE.Vector3(); // 頭の向き
    this.clingQ = new THREE.Quaternion(); // 幹にはりついた姿勢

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

  /** (fromX, fromZ) から遠ざかるように、すばやく逃げる（逃げる虫だけ） */
  flee(fromX, fromZ) {
    if (!this.def.flees || this.tamed) return;
    if (this.state !== 'flee') this.events.push('fled');
    this.state = 'flee';
    this.timer = this.def.flees.seconds;
    this.fleeFrom.x = fromX;
    this.fleeFrom.z = fromZ;
    this.lure = null;
  }

  /** 敵がダメージを受ける。sleep を渡すと、その秒数だけ動けなくなる */
  takeDamage(amount, fromX, fromZ, sleep = 0) {
    if (!this.def.hostile || this.dead) return;
    this.hp -= amount;
    if (sleep > 0) this.sleepTimer = Math.max(this.sleepTimer, sleep);
    // 攻撃された向きに、少しのけぞる
    const dx = this.pos.x - fromX;
    const dz = this.pos.z - fromZ;
    const d = Math.hypot(dx, dz) || 1;
    this.pos.x += (dx / d) * 0.9;
    this.pos.z += (dz / d) * 0.9;
    this.world.resolve(this.pos, this.def.radius * 0.85);
    this.state = 'chase'; // 攻撃されたら、かならず向かってくる
    this.biteCooldown = Math.max(this.biteCooldown, 0.5);
    if (this.hp <= 0) {
      this.dead = true;
      this.respawnT = this.def.hostile.respawn;
      this.model.group.visible = false;
      this.events.push('defeated');
    } else {
      this.events.push('hurt');
    }
  }

  /** 敵の動き：小人を見つけると追いかけて、かみつく。遠くまで追うと、あきらめて帰る */
  updateHostile(dt, ctx) {
    const h = this.def.hostile;
    const pl = ctx.player;
    if (this.sleepTimer > 0) {
      this.sleepTimer -= dt; // 眠りの煙で動けない
      return;
    }
    this.biteCooldown = Math.max(0, this.biteCooldown - dt);
    this.pounceCooldown = Math.max(0, this.pounceCooldown - dt);
    const dx = pl.pos.x - this.pos.x;
    const dz = pl.pos.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    const dy = pl.pos.y - this.pos.y;
    const flies = !!h.flies;
    const dist = flies ? Math.hypot(d, dy) : d; // 空を飛ぶ敵は、高さもふくめた距離で考える
    const reachable = !pl.dead && (flies || Math.abs(dy) < 3.2);
    const fromHome = Math.hypot(this.pos.x - this.home.x, this.pos.z - this.home.z);
    const hiding = !!h.hidesInRain && !!ctx.env && ctx.env.raining; // 雨の間は、巣に帰って出てこない
    if (flies) {
      // 追いかけるときは小人の高さへ、ふだんは決まった高さを飛ぶ
      const ground = this.world.heightAt(this.pos.x, this.pos.z);
      const wantAlt = this.state === 'chase' ? Math.max(0.3, pl.pos.y - ground + 0.3) : h.cruise;
      this.alt = damp(this.alt, wantAlt, this.state === 'chase' ? 2.6 : 1.2, dt);
    }
    if (hiding && this.state !== 'return' && fromHome > 3) this.state = 'return';
    if (this.state !== 'chase' && this.state !== 'return' && reachable && !hiding && dist < h.aggro) {
      this.state = 'chase';
      this.events.push('aggro');
    }
    if (this.state === 'chase') {
      if (!reachable || dist > h.aggro * 1.8 || fromHome > h.leash) {
        this.state = 'return';
        return;
      }
      let speed = h.speed;
      if (h.pounce) {
        if (this.pounceT > 0) {
          this.pounceT -= dt;
          speed = h.pounce;
        } else if (d > 4 && d < 9 && this.pounceCooldown <= 0) {
          this.pounceT = 0.4;
          this.pounceCooldown = 3.5;
          this.attackT = 1;
        }
      }
      const reach = this.def.radius + (pl.isMounted ? pl.mount.def.radius : 0.3) + 0.55;
      if (d > reach - 0.25) this.moveToward(pl.pos.x, pl.pos.z, speed, dt);
      else this.yaw = angleDamp(this.yaw, Math.atan2(dx, dz), 8, dt);
      if (dist < reach && this.biteCooldown <= 0) {
        this.biteCooldown = h.cooldown;
        this.attackT = 1;
        pl.hurt(h.damage, d > 1e-3 ? dx / d : 0, d > 1e-3 ? dz / d : 0);
        this.events.push('bite');
      }
      return;
    }
    if (this.state === 'return') {
      // すみかに帰る（帰るとちゅうは、小人を追わない）
      this.moveToward(this.home.x, this.home.z, h.speed * 0.7, dt);
      if (fromHome < 3) {
        this.state = 'idle';
        this.timer = 1;
      }
      return;
    }
    this.wander(dt);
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
      this.shelled = false;
    }
    this.foe = null;
  }

  /** 幹の表面に体を置き、はりついた姿勢を計算する */
  placeOnTrunk() {
    const c = this.cling;
    const t = this.world.tree;
    const r = trunkSurface(c.a, c.y);
    const n = this.clingN.set(Math.sin(c.a), 0, Math.cos(c.a));
    this.pos.set(t.x + n.x * r, c.y, t.z + n.z * r);
    // 頭の向き：phi が 0 なら真上、プラスなら（外から見て）右
    const sp = Math.sin(c.phi);
    const dir = this.clingDir.set(Math.cos(c.a) * sp, Math.cos(c.phi), -Math.sin(c.a) * sp);
    const side = _v.crossVectors(n, dir);
    this.clingQ.setFromRotationMatrix(_m.makeBasis(side, n, dir));
    this.alt = Math.max(0, c.y - this.world.heightAt(this.pos.x, this.pos.z));
  }

  /** 幹からはなれる。takeOff が true なら飛び立ち、false なら地面に降りる */
  release(takeOff) {
    const n = this.clingN;
    const out = takeOff ? 2.4 : this.def.radius * 0.85 + 0.6;
    this.pos.x += n.x * out;
    this.pos.z += n.z * out;
    this.yaw = Math.atan2(n.x, n.z);
    this.cling = null;
    this.alt = takeOff ? Math.max(0, this.pos.y - this.world.heightAt(this.pos.x, this.pos.z)) : 0;
    this.altVel = takeOff ? 3 : 0;
    this.speedNow = 0;
  }

  /** 幹につかまっているときの操作：W・Sで上下、A・Dで横、Spaceで飛び立つ */
  driveCling(dt, input) {
    const c = this.cling;
    const cl = this.def.ability.cling;
    if (input.wasPressed('Space')) {
      this.release(true);
      return;
    }
    const up = (input.down('KeyW') ? 1 : 0) - (input.down('KeyS') ? 1 : 0);
    const side = (input.down('KeyD') ? 1 : 0) - (input.down('KeyA') ? 1 : 0);
    const len = Math.hypot(up, side);
    this.moving = len > 0;
    this.speedNow = len > 0 ? cl.speed : 0;
    if (len > 0) {
      c.phi = angleDamp(c.phi, Math.atan2(side, up), 9, dt);
      c.y = Math.min(cl.maxY, c.y + (up / len) * cl.speed * dt);
      c.a += ((side / len) * cl.speed * dt) / trunkSurface(c.a, c.y);
    }
    this.placeOnTrunk();
    if (this.alt < 0.9) this.release(false); // 根元まで降りたら、地面に立つ
  }

  /** 乗っている小人の入力で動く。向きを変えながら前へ進むので、生き物らしい曲がり方になる。 */
  drive(dt, dx, dz, active, input) {
    if (this.cling) {
      this.driveCling(dt, input);
      return;
    }
    const wading = this.alt < 0.3 && this.world.inWater(this.pos.x, this.pos.z);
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

    // 大きな木の幹に向かって進むと、幹につかまる（飛んでいればその高さで、歩いていれば少し押しつづけると根元から）
    let pushing = false;
    if (this.def.ability && this.def.ability.cling && active) {
      const t = this.world.tree;
      const ox = this.pos.x - t.x;
      const oz = this.pos.z - t.z;
      const d = Math.hypot(ox, oz);
      const touching = d < t.r + 0.3 + this.def.radius * 0.85 + 0.6;
      const facingTrunk = (ox * Math.sin(this.yaw) + oz * Math.cos(this.yaw)) / d < -0.35;
      if (touching && facingTrunk) {
        pushing = true;
        this.pushT += dt;
        if (this.alt > 1.2 || this.pushT > 0.4) {
          const y = this.alt > 1.2 ? this.pos.y : this.world.heightAt(this.pos.x, this.pos.z) + 1.8;
          this.cling = { a: Math.atan2(ox, oz), y, phi: 0 };
          this.altVel = 0;
          this.speedNow = 0;
          this.pushT = 0;
          this.placeOnTrunk();
          this.events.push('cling');
        }
      }
    }
    if (!pushing) this.pushT = 0;
  }

  moveToward(tx, tz, speed, dt) {
    const dx = tx - this.pos.x;
    const dz = tz - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) return;
    this.yaw = angleDamp(this.yaw, Math.atan2(dx, dz), 6, dt);
    const step = Math.min(d, speed * dt);
    const px = this.pos.x;
    const pz = this.pos.z;
    this.pos.x += (dx / d) * step;
    this.pos.z += (dz / d) * step;
    this.world.resolve(this.pos, this.def.radius * 0.85);
    // 石やキノコに引っかかって進めないときは、横にずれて回りこむ
    if (step > 1e-4 && Math.hypot(this.pos.x - px, this.pos.z - pz) < step * 0.5) {
      this.pos.x += (-dz / d) * step * this.dodge;
      this.pos.z += (dx / d) * step * this.dodge;
      this.world.resolve(this.pos, this.def.radius * 0.85);
      this.stuckT += dt;
      if (this.stuckT > 1.2) {
        this.dodge = -this.dodge; // しばらく抜けられなければ、反対側から回りこむ
        this.stuckT = 0;
      }
    } else if (this.stuckT > 0) {
      this.stuckT = Math.max(0, this.stuckT - dt * 0.5);
    }
    this.moving = true;
    this.speedNow = speed;
  }

  updateWild(dt, ctx) {
    if (this.def.hostile) {
      this.updateHostile(dt, ctx);
      return;
    }
    if (this.isAsleep || this.trapTimer > 0) return; // 気絶している間・罠にかかっている間は動かない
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
    // 逃げている途中
    if (this.state === 'flee') {
      this.timer -= dt;
      const ax = this.pos.x - this.fleeFrom.x;
      const az = this.pos.z - this.fleeFrom.z;
      const ad = Math.hypot(ax, az) || 1;
      this.moveToward(this.pos.x + (ax / ad) * 10, this.pos.z + (az / ad) * 10, this.def.flees.speed, dt);
      if (this.timer <= 0) {
        this.state = 'idle';
        this.timer = 1.5;
        this.home.x = this.pos.x; // 逃げた先を、新しいすみかにする
        this.home.z = this.pos.z;
      }
      return;
    }
    // すばやい虫・こわがりな虫は、小人が近づくと逃げる
    const f = this.def.flees;
    if (f && !this.isEating && !this.pendingTame) {
      const scared = f.runSpeed ? (d < f.range && pl.hSpeed > f.runSpeed) || (d < f.closeRange && pl.hSpeed > 1) : d < f.range;
      if (scared) {
        this.flee(pl.pos.x, pl.pos.z);
        return;
      }
    }
    // 走って近づかれたり、近くに飛び降りられたりすると、おどろいて丸くなる
    if (this.def.curlsWhenScared && !this.isEating && d < 4.6 && (pl.hSpeed > 6.8 || (pl.landed && d < 3.6))) {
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

    if (this.lure || this.calming) return; // 罠に向かっている・小人のそばで落ち着いている
    this.wander(dt);
  }

  /** ふだんの動き：すみかの近くをうろうろする */
  wander(dt) {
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
    // 敵と戦う（「待機」の指示のときは戦わない。高く飛んでいる敵には届かない）
    if (this.foe && (this.foe.dead || this.order === 'stay' || !this.def.combat || d > 42 || this.foe.alt > 3)) this.foe = null;
    if (this.foe) {
      const foe = this.foe;
      const fx = foe.pos.x - this.pos.x;
      const fz = foe.pos.z - this.pos.z;
      const fd = Math.hypot(fx, fz);
      this.foeCooldown = Math.max(0, this.foeCooldown - dt);
      if (fd > this.def.radius + foe.def.radius + 0.5) {
        this.moveToward(foe.pos.x, foe.pos.z, this.def.followSpeed, dt);
      } else {
        this.yaw = angleDamp(this.yaw, Math.atan2(fx, fz), 8, dt);
        if (this.foeCooldown <= 0) {
          this.foeCooldown = this.def.combat.cooldown;
          this.attackT = 1;
          foe.takeDamage(this.def.combat.damage, this.pos.x, this.pos.z);
          this.events.push('allyHit');
        }
      }
      return;
    }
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
    // 夜にだけ出る虫：野生のうちは、昼になるとかくれ、夜になると出てくる
    if (this.def.nightOnly) {
      const night = !ctx.env || ctx.env.isNight;
      if (this.dayHidden && (night || this.tamed)) {
        this.dead = false;
        this.dayHidden = false;
        this.model.group.visible = true;
        this.state = 'idle';
        this.timer = 1;
      } else if (!this.dayHidden && !night && !this.tamed && !this.pendingTame) {
        this.dead = true;
        this.dayHidden = true;
        this.calming = false;
        this.model.group.visible = false;
      }
      if (this.dayHidden) return;
    }
    if (this.dead) {
      // 倒された敵は、しばらくすると、すみかにまた出てくる
      this.respawnT -= dt;
      if (this.respawnT <= 0) {
        this.dead = false;
        this.hp = this.def.hostile.hp;
        this.pos.x = this.home.x;
        this.pos.z = this.home.z;
        this.state = 'idle';
        this.timer = 2;
        this.sleepTimer = 0;
        this.model.group.visible = true;
      }
      return;
    }
    if (!this.mounted) {
      this.moving = false;
      this.speedNow = 0;
      if (this.tamed) this.updateTamed(dt, ctx);
      else {
        this.updateWild(dt, ctx);
        getTamingMethod(this.def).update(this, dt, ctx);
      }
      if (this.def.flutters) {
        // ひらひら飛ぶ虫：移動するときは浮かび、休むときは地面にとまる
        const fl = this.def.flutters;
        const want = this.tamed ? (this.order === 'stay' ? 0 : fl.follow) : this.moving ? fl.alt : 0;
        this.alt = damp(this.alt, want, 2.5, dt);
        if (this.alt < 0.02) this.alt = 0;
      } else if (this.alt > 0 && !(this.def.hostile && this.def.hostile.flies)) {
        // 乗っていないときに浮いていたら、ゆっくり地面に降りる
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
        this.trapTimer = 0;
        this.calming = false;
        this.lure = null;
        if (this.trapItem) {
          ctx.pickups.remove(this.trapItem); // かかっていた罠は、役目を終えて消える
          this.trapItem = null;
        }
        this.events.push('tamed');
      }
    }
    const curled = (this.state === 'curl' && !this.tamed) || this.rolling || this.shelled;
    this.curl = damp(this.curl, curled ? 1 : 0, 9, dt);
    this.fly = damp(this.fly, this.alt > 0.15 && !this.cling ? 1 : 0, 7, dt);
    this.attackT = Math.max(0, this.attackT - dt / 0.45);
    const g = this.model.group;
    if (this.cling) {
      g.position.copy(this.pos);
      g.quaternion.copy(this.clingQ);
    } else {
      this.pos.y = this.world.heightAt(this.pos.x, this.pos.z) + this.alt;
      g.position.copy(this.pos);
      g.rotation.set(0, this.yaw, 0);
    }
    this.model.pose({
      curl: this.curl,
      time: ctx.time + this.home.x,
      moving: this.moving,
      eating: this.isEating,
      asleep: this.isAsleep,
      fly: this.fly,
      roll: this.rolling ? this.rollAngle : 0,
      charging: this.state === 'charge' && !this.tamed,
      attack: Math.sin(Math.PI * (1 - this.attackT)), // 0→1→0 と動く
    });
  }
}
