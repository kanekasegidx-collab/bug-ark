// 虫1匹ぶんの動き：野生（うろうろ・おどろく・怒る・気絶）／仲間（ついてくる・待つ）／乗られている
import * as THREE from 'three';
import { damp, angleDamp, clamp } from '../util.js';
import { trunkSurface, BIOME_LAIRS } from '../world.js';
import { BUG_TYPES } from './bugTypes.js';
import { ABILITIES } from './abilities.js';
import { wildMove, wildTick, wildRollAway } from './wildMoves.js';
import { getTamingMethod } from '../taming/index.js';
import { newGrowth, makeIndividual, allyMaxHp, damageMult, speedMult, addExp, FAINT_SECONDS, REVIVE_RATIO } from '../growth.js';

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();

export class Bug {
  constructor(scene, world, typeId, x, z, rng) {
    this.typeId = typeId;
    this.def = BUG_TYPES[typeId];
    this.world = world;
    this.rng = rng;
    this.model = this.def.createModel(rng);
    this.indiv = makeIndividual(typeId, x, z); // 生まれつきの個体差（大きさ・体力・力・速さ）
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

    // 戦いに使う情報（すべての虫が体力を持つ。野生のうちに倒されると、しばらくして、すみかにまた出てくる）
    this.hp = this.baseHp; // 体力
    this.angryT = 0; // 反撃する虫（retaliate）が、怒っている残り時間
    this.alarm = false; // 仲間を呼んだか（アリやスズメバチは、1匹が怒ると、まわりの仲間も怒る）
    this.onSurface = false; // 石や缶の上に乗っているか
    this.dead = false; // 倒されて、いなくなっているか
    this.respawnT = 0; // また出てくるまでの残り時間
    this.biteCooldown = 0;
    // 仲間になってからの成長（growth.js）。体力は、仲間になると「もとの体力×倍率＋成長」になる
    this.growth = newGrowth();
    this.faintT = 0; // ひんしで動けない残り時間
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
    this.model.group.scale.setScalar(this.def.size * this.indiv.size); // 実物の大きさにそろえる（個体差つき）
    this.model.group.position.copy(this.pos);
    this.model.group.rotation.y = this.yaw;
    scene.add(this.model.group);
    this.gait = 0; // 歩いた距離の合計（脚の動きに使う）
    this.arc = null; // 野生のひと飛びの最中（wildMoves.js）
    this.arcCool = 1 + this.rng() * 5; // 次のひと飛びまでの秒数
    this.curlT = 0; // 丸まってからの経過秒（転がって逃げる動きに使う）
    this.prevX = x;
    this.prevZ = z;
    this.lookA = 0; // 小人を目で追う向き
    this.carrying = false; // 葉を運んでいるか（ハキリアリ）
    this.trailGoal = null;
    this.gatherT = 0; // 仲間になってから、次に物を運んでくるまでの時間
    // 通信プレイ：owner＝仲間にした人（'host' か 'guest'）、feeder＝いま餌をあげている人、puppet＝ホストの動きをそのまま映すだけの虫（ゲスト側）
    this.owner = 'host';
    this.feeder = null;
    this.puppet = false;
    this.net = null;
  }

  /** いま、小人と戦う気でいる野生の虫か（襲ってくる気性の虫、または、たたかれて怒っている虫） */
  get isEnemy() {
    return !this.tamed && !this.dead && !!(this.def.hostile || this.angryT > 0);
  }

  /** 体力の上限。仲間になると、成長に応じた別の数字になる */
  get maxHp() {
    return this.tamed ? allyMaxHp(this.def, this.growth, this.indiv.hp) : this.baseHp;
  }

  /** 野生のときの体力（個体差つき） */
  get baseHp() {
    return Math.round(this.def.hp * this.indiv.hp);
  }

  get dmgMult() {
    return (this.tamed ? damageMult(this.growth) : 1) * this.indiv.pow;
  }

  get spdMult() {
    return (this.tamed ? speedMult(this.growth) : 1) * this.indiv.spd;
  }

  /** ひんし：体力がなくなって、しばらく動けない（仲間はいなくならない） */
  get isFainted() {
    return this.faintT > 0;
  }

  /** 経験値をもらう（仲間だけ）。レベルが上がったら 'levelUp' の知らせを出す */
  gainExp(amount) {
    if (!this.tamed || this.dead) return;
    const ups = addExp(this.growth, amount);
    if (ups > 0) {
      this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.25); // レベルが上がると、少し元気になる
      this.events.push('levelUp');
    }
  }

  /** ポイントを割り振る。できたら true */
  spendPoint(stat) {
    const g = this.growth;
    if (!this.tamed || g.points <= 0 || !(stat in g.alloc)) return false;
    const before = this.maxHp;
    g.alloc[stat] += 1;
    g.points -= 1;
    this.hp += this.maxHp - before; // 上限がふえたぶん、体力もふえる
    return true;
  }

  /** 仲間が敵にやられる。体力が0になると「ひんし」になる（乗っていたら、降ろされる） */
  hurtAlly(amount, fromX, fromZ) {
    if (!this.tamed || this.faintT > 0 || this.dead) return false;
    this.hp = Math.max(0, this.hp - amount * (this.shelled ? 0 : 1) * (this.curl > 0.5 ? 0.5 : 1));
    const dx = this.pos.x - fromX;
    const dz = this.pos.z - fromZ;
    const d = Math.hypot(dx, dz) || 1;
    this.pos.x += (dx / d) * 0.6;
    this.pos.z += (dz / d) * 0.6;
    this.world.resolve(this.pos, this.def.radius * 0.85);
    this.events.push('allyHurt');
    if (this.hp <= 0) {
      this.faintT = FAINT_SECONDS;
      this.foe = null;
      this.events.push('fainted');
      return true;
    }
    return false;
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
    this.curlT = 0;
    this.events.push('startled');
  }

  /** (fromX, fromZ) から遠ざかるように、すばやく逃げる（逃げる虫だけ） */
  flee(fromX, fromZ) {
    if (!this.def.flees || this.tamed) return;
    if (this.state !== 'flee') this.events.push('fled');
    this.state = 'flee';
    if (this.arc && this.arc.mode === 'walk') this.arc = null; // 歩きのジャンプの途中なら、すぐ逃げのジャンプに切りかえる
    this.arcCool = 0;
    this.timer = this.def.flees.seconds;
    this.fleeFrom.x = fromX;
    this.fleeFrom.z = fromZ;
    this.lure = null;
  }

  /**
   * 野生の虫がダメージを受ける。
   *   気絶させた一撃（nonLethal）では、体力が1より下がらない。そのあとの攻撃は、倒せてしまう
   *   丸まっている間は、ダメージが半分
   *   襲ってくる気性の虫・反撃する虫は、攻撃した相手に向かってくる。こわがりな虫は、逃げる
   */
  takeDamage(amount, fromX, fromZ, nonLethal = false, by = null) {
    if (this.dead || this.tamed) return;
    if (this.state === 'curl' || this.curl > 0.5) amount *= 0.5;
    const hpBefore = this.hp;
    this.hp -= amount;
    if (nonLethal) this.hp = Math.max(this.hp, 1); // 気絶させた一撃では、倒してしまわない
    if (by) by.gainExp(Math.max(0, hpBefore - Math.max(0, this.hp)) * 0.7); // 当てたぶんだけ、経験値
    // 攻撃された向きに、少しのけぞる
    const dx = this.pos.x - fromX;
    const dz = this.pos.z - fromZ;
    const d = Math.hypot(dx, dz) || 1;
    this.pos.x += (dx / d) * 0.9;
    this.pos.z += (dz / d) * 0.9;
    this.world.resolve(this.pos, this.def.radius * 0.85);
    if (this.hp > 0 && !this.isAsleep) {
      const cfg = this.def.hostile || this.def.retaliate;
      if (cfg) {
        if (this.state !== 'chase') this.events.push('aggro');
        this.state = 'chase'; // 攻撃されたら、かならず向かってくる
        this.biteCooldown = Math.max(this.biteCooldown, 0.5);
        if (this.def.retaliate && !this.def.hostile) {
          if (this.angryT <= 0) {
            this.home.x = this.pos.x; // 反撃を始めた場所を、新しい縄張りにする（追いかけすぎて、すぐ帰ってしまわないように）
            this.home.z = this.pos.z;
          }
          this.angryT = this.def.retaliate.seconds;
        }
        if (cfg.alert) this.alarm = true;
      } else if (this.def.flees) {
        this.flee(fromX, fromZ);
      }
    }
    if (this.hp <= 0) {
      this.dead = true;
      this.respawnT = this.def.respawn;
      this.model.group.visible = false;
      this.foe = null;
      this.releaseTrap();
      this.events.push('defeated');
      this.killedBy = by;
      if (by) by.gainExp(this.def.hp * 0.8); // とどめを刺した虫には、ボーナス
    } else {
      this.events.push('hurt');
    }
  }

  /** 罠にかかっていたら、罠をはずす（倒されたときなど） */
  releaseTrap() {
    this.trapTimer = 0;
    if (this.trapItem) {
      this.trapItem.locked = false;
      this.trapItem = null;
    }
  }

  /** 敵の動き：小人を見つけると追いかけて、かみつく。遠くまで追うと、あきらめて帰る */
  updateHostile(dt, ctx, h) {
    const pl = ctx.player;
    this.biteCooldown = Math.max(0, this.biteCooldown - dt);
    this.pounceCooldown = Math.max(0, this.pounceCooldown - dt);
    // ねらう場所。小人が虫に乗っているときは、その虫の体の中心をねらう
    // （座る位置は体の中心より前にあるので、小人をねらうと、後ろから来た敵は虫の体にじゃまされて永久にとどかなかった）
    const tx = pl.isMounted ? pl.mount.pos.x : pl.pos.x;
    const tz = pl.isMounted ? pl.mount.pos.z : pl.pos.z;
    const dx = tx - this.pos.x;
    const dz = tz - this.pos.z;
    const d = Math.hypot(dx, dz);
    // 高さの差は「足元どうし」で比べる。小人が虫に乗っているときは、その虫の足元の高さを使う
    // （背の高い虫に乗ると小人の位置が高くなり、それだけで「とどかない」あつかいになっていた不具合を直した）
    const footY = pl.isMounted ? pl.mount.pos.y : pl.pos.y;
    const dy = footY - this.pos.y;
    const flies = !!h.flies;
    const dist = flies ? Math.hypot(d, dy) : d; // 空を飛ぶ敵は、高さもふくめた距離で考える
    const reachable = !pl.dead && (flies || Math.abs(dy) < 3.2 + this.def.radius * 0.4); // 大きな虫ほど、高い所にもとどく
    const fromHome = Math.hypot(this.pos.x - this.home.x, this.pos.z - this.home.z);
    const hiding = !!h.hidesInRain && !!ctx.env && ctx.env.raining; // 雨の間は、巣に帰って出てこない
    if (flies) {
      // 追いかけるときは小人の高さへ、ふだんは決まった高さを飛ぶ
      const ground = this.world.heightAt(this.pos.x, this.pos.z);
      const wantAlt = this.state === 'chase' ? Math.max(0.3, pl.pos.y - ground + 0.3) : h.cruise;
      this.alt = damp(this.alt, wantAlt, this.state === 'chase' ? 2.6 : 1.2, dt);
    }
    if (hiding && this.state !== 'return' && fromHome > 3) this.state = 'return';
    if (this.state !== 'chase' && this.state !== 'return' && reachable && !hiding && h.aggro > 0 && dist < h.aggro) {
      this.state = 'chase';
      this.events.push('aggro');
    }
    if (this.state === 'chase') {
      if (!reachable || dist > (h.giveUp ?? h.aggro * 1.8) || fromHome > h.leash) {
        this.state = 'return';
        return;
      }
      let speed = h.speed * this.indiv.spd;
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
      if (d > reach - 0.25) this.moveToward(tx, tz, speed, dt);
      else this.yaw = angleDamp(this.yaw, Math.atan2(dx, dz), 8, dt);
      if (dist < reach && this.biteCooldown <= 0) {
        this.biteCooldown = h.cooldown;
        this.attackT = 1;
        pl.hurt(h.damage * this.indiv.pow, d > 1e-3 ? dx / d : 0, d > 1e-3 ? dz / d : 0);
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
    this.altVel = takeOff && this.ability && this.ability.airborne ? 3 : 0; // 飛べない虫は、飛び降りて落ちる
    this.speedNow = 0;
  }

  /** 幹につかまっているときの操作：W・Sで上下、A・Dで横、Spaceで飛び立つ */
  driveCling(dt, input) {
    const c = this.cling;
    const cl = this.def.cling;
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

  /** 体の高さを、地面（または乗っている石・缶の上面）に合わせる */
  syncHeight() {
    if (this.cling) return;
    const gy = this.world.heightAt(this.pos.x, this.pos.z);
    let y = gy + this.alt;
    this.onSurface = false;
    const top = this.world.surfaceTop(this.pos.x, this.pos.z);
    // 上面より上から降りてきたら、上面に乗る（下から入りこんでいたら、そのまま）
    if (top > gy + 0.05 && y <= top + 0.02 && this.pos.y >= top - 0.6) {
      y = top;
      this.alt = top - gy;
      this.onSurface = true;
      if (this.altVel < 0) this.altVel = 0;
    }
    this.pos.y = y;
  }

  /** 乗っている小人の入力で動く。向きを変えながら前へ進むので、生き物らしい曲がり方になる。 */
  drive(dt, dx, dz, active, input) {
    if (this.cling) {
      this.driveCling(dt, input);
      return;
    }
    // 飛べない虫は、浮いていたら（幹から飛び降りたときなど）落ちる
    const ab = this.ability;
    if (!(ab && ab.airborne) && this.alt > 0) {
      this.altVel -= 24 * dt;
      this.alt = Math.max(0, this.alt + this.altVel * dt);
      if (this.alt === 0) this.altVel = 0;
    }
    const wading = this.alt < 0.3 && this.world.inWater(this.pos.x, this.pos.z);
    let speed = this.def.mountSpeed * this.spdMult;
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
    if (this.def.cling && active) {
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
          this.rolling = false;
          this.rollAngle = 0;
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
    this.syncHeight(); // 座っている小人の位置が1コマおくれないよう、ここで高さまで決めておく
  }

  moveToward(tx, tz, speed, dt) {
    if (wildMove(this, tx, tz, dt)) return; // 野生の虫は、その虫らしい動き（ジャンプなど）で進むことがある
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
    if (this.isAsleep || this.trapTimer > 0) return; // 気絶している間・罠にかかっている間は動かない
    if (this.def.hostile) {
      this.updateHostile(dt, ctx, this.def.hostile);
      return;
    }
    // たたかれて怒っている間は、反撃する（怒りがおさまると、すみかに帰る）
    const re = this.def.retaliate;
    if (re && (this.angryT > 0 || this.state === 'chase' || this.state === 'return')) {
      this.angryT = Math.max(0, this.angryT - dt);
      if (this.angryT <= 0 && this.state === 'chase') this.state = 'return';
      this.updateHostile(dt, ctx, re);
      return;
    }
    const pl = ctx.player;
    const dx = pl.pos.x - this.pos.x;
    const dz = pl.pos.z - this.pos.z;
    const d = Math.hypot(dx, dz);

    if (this.state === 'curl') {
      this.timer -= dt;
      wildRollAway(this, dt, pl.pos.x, pl.pos.z); // ダンゴムシは、丸まってから転がって逃げる
      if (this.timer <= 0) {
        this.state = 'idle';
        this.timer = 1.2;
        this.rolling = false;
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
  /**
   * 巣と植物の間を行き来する（ハキリアリ）。植物に着いたら葉を切り取り、頭にかかげて巣へ運ぶ。
   */
  wanderTrail(dt) {
    const nest = BIOME_LAIRS[this.def.trail.lair];
    const spots = (this.world.biome && this.world.biome.cutSpots) || [];
    if (!spots.length) return false;
    if (!this.trailGoal) {
      // 行き先を決める：葉を持っていなければ植物へ、持っていれば巣へ
      const base = this.carrying ? nest : spots[Math.floor(this.rng() * spots.length)];
      const a = this.rng() * Math.PI * 2;
      const r = (this.carrying ? 3.2 : 1.6) + this.rng() * 1.6;
      this.trailGoal = { x: base.x + Math.cos(a) * r, z: base.z + Math.sin(a) * r };
      this.trailT = 30;
    }
    if (this.timer > 0) {
      // 葉を切っている／巣に下ろしている間は、立ち止まる
      this.timer -= dt;
      return true;
    }
    this.trailT -= dt;
    this.moveToward(this.trailGoal.x, this.trailGoal.z, this.def.wanderSpeed * this.indiv.spd * (this.carrying ? 0.85 : 1), dt);
    if (this.trailT <= 0 || Math.hypot(this.trailGoal.x - this.pos.x, this.trailGoal.z - this.pos.z) < 0.6) {
      this.carrying = !this.carrying;
      this.trailGoal = null;
      this.timer = 1.2 + this.rng() * 1.5;
    }
    return true;
  }

  wander(dt) {
    if (this.def.trail && this.wanderTrail(dt)) return;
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
      this.moveToward(this.target.x, this.target.z, this.def.wanderSpeed * this.indiv.spd, dt);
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
    // 物を集めてくる虫（ハキリアリ＝葉っぱ）：ついてきている間、ときどき運んできてくれる
    const gathers = this.def.gathers;
    if (gathers && this.order !== 'stay' && !this.mounted) {
      this.gatherT += dt;
      this.carrying = this.gatherT > gathers.seconds - 8; // わたす少し前から、葉をかかげて歩く
      if (this.gatherT >= gathers.seconds && d < 7) {
        this.gatherT = 0;
        this.carrying = false;
        this.events.push('gift');
      }
    } else if (gathers) this.carrying = false;
    // 敵と戦う（「待機」の指示のときは戦わない。高く飛んでいる敵には届かない）
    if (this.foe && (this.foe.dead || this.order === 'stay' || !this.def.combat || d > 42 || this.foe.alt > 3 || this.foe.isAsleep)) this.foe = null;
    if (this.foe) {
      const foe = this.foe;
      const fx = foe.pos.x - this.pos.x;
      const fz = foe.pos.z - this.pos.z;
      const fd = Math.hypot(fx, fz);
      this.foeCooldown = Math.max(0, this.foeCooldown - dt);
      if (fd > this.def.radius + foe.def.radius + 0.5) {
        this.moveToward(foe.pos.x, foe.pos.z, this.def.followSpeed * this.spdMult, dt);
      } else {
        this.yaw = angleDamp(this.yaw, Math.atan2(fx, fz), 8, dt);
        if (this.foeCooldown <= 0) {
          this.foeCooldown = this.def.combat.cooldown;
          this.attackT = 1;
          foe.takeDamage(this.def.combat.damage * this.dmgMult, this.pos.x, this.pos.z, false, this);
          this.events.push('allyHit');
        }
        // 敵も、戦っている相手に反撃する（眠っている・気絶している敵はしない）
        const cfg = foe.def.hostile || foe.def.retaliate;
        if (cfg && !foe.dead && !foe.isAsleep && foe.biteCooldown <= 0) {
          foe.biteCooldown = cfg.cooldown;
          foe.attackT = 1;
          foe.events.push('bite');
          this.hurtAlly(cfg.damage * 0.6, foe.pos.x, foe.pos.z);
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
      const speed = Math.min(this.def.followSpeed * this.spdMult, Math.max(1.5, (d - near + 0.5) * 2.6));
      this.moveToward(pl.pos.x, pl.pos.z, speed, dt);
    }
  }

  update(dt, ctx) {
    if (this.puppet && !this.mounted) {
      this.updatePuppet(dt, ctx);
      return;
    }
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
        this.hp = this.baseHp;
        this.pos.x = this.home.x;
        this.pos.z = this.home.z;
        this.state = 'idle';
        this.timer = 2;
        this.sleepTimer = 0;
        this.angryT = 0;
        this.model.group.visible = true;
      }
      return;
    }
    if (this.tamed && this.faintT > 0) {
      // ひんし：その場で倒れて動けない。時間がたつと、体力をすこし取りもどして立ち上がる
      this.faintT -= dt;
      this.foe = null;
      this.moving = false;
      this.speedNow = 0;
      this.rolling = false;
      if (this.faintT <= 0) {
        this.faintT = 0;
        this.hp = Math.max(1, Math.round(this.maxHp * REVIVE_RATIO));
        this.events.push('revived');
      }
    } else if (this.tamed && !this.foe && this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.012 * dt); // 戦っていなければ、すこしずつ回復
    }
    if (!this.mounted && !(this.tamed && this.faintT > 0)) {
      this.moving = false;
      this.speedNow = 0;
      if (this.tamed) this.updateTamed(dt, ctx);
      else {
        this.updateWild(dt, ctx);
        getTamingMethod(this.def).update(this, dt, ctx);
      }
      const wildFlyer = !this.tamed && !!(this.def.hostile && this.def.hostile.flies); // 空を飛ぶ野生の敵は、高さを自分で決めている
      const arcing = wildTick(this, dt, ctx.time);
      if (this.isAsleep) {
        this.alt = Math.max(0, this.alt - 10 * dt); // 眠っているときは、空を飛ぶ虫も地面に落ちる
      } else if (arcing) {
        // 野生のひと飛びの最中：高さは wildTick が決めている
      } else if (this.def.flutters && !wildFlyer) {
        // ひらひら飛ぶ虫：動いているときは浮かび、止まっているときは地面におりる（仲間も、立ちどまると地面にとまる）
        const fl = this.def.flutters;
        const want = this.tamed ? (this.order === 'stay' || !this.moving ? 0 : fl.follow) : this.moving ? fl.alt : 0;
        const bob = want > 0 && !this.tamed && this.def.wild && this.def.wild.erratic ? Math.sin(ctx.time * 3 + this.home.x) * fl.alt * 0.3 : 0; // ふわふわ上下する
        this.alt = damp(this.alt, want + bob, 2.5, dt);
        if (this.alt < 0.02) this.alt = 0;
      } else if (this.alt > 0 && !wildFlyer) {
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
        this.owner = this.feeder === 'guest' ? 'guest' : 'host';
        this.feeder = null;
        this.state = 'idle';
        this.stun = 0;
        this.sleepTimer = 0;
        this.order = 'follow';
        this.hp = this.maxHp; // 仲間になると、成長に合わせた体力にそろえる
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
    this.updateVisual(dt, ctx);
  }

  /** ゲスト側：ホストから届いた状態に合わせて、なめらかに動かすだけ（考えて動くのはホスト） */
  updatePuppet(dt, ctx) {
    const n = this.net;
    if (this.dead || this.dayHidden) {
      this.model.group.visible = false;
      if (n) this.pos.set(n.x, n.y, n.z);
      return;
    }
    if (n) {
      if (Math.hypot(n.x - this.pos.x, n.z - this.pos.z) > 7) this.pos.set(n.x, n.y, n.z);
      else {
        const k = Math.min(1, dt * 14);
        this.pos.x += (n.x - this.pos.x) * k;
        this.pos.z += (n.z - this.pos.z) * k;
        this.pos.y += (n.y - this.pos.y) * k;
      }
      this.yaw = angleDamp(this.yaw, n.yaw, 14, dt);
    }
    if (this.eatTimer > 0) this.eatTimer -= dt;
    const pp = ctx.player.pos;
    if (Math.abs(this.pos.x - pp.x) + Math.abs(this.pos.z - pp.z) > 330) {
      this.model.group.visible = false; // 遠い虫は、描かない・動かさない
      return;
    }
    this.updateVisual(dt, ctx);
  }

  /** 体の見た目（位置・向き・脚の動き）を、いまの状態に合わせる */
  updateVisual(dt, ctx) {
    const curled = (this.state === 'curl' && !this.tamed) || this.rolling || this.shelled;
    this.curl = damp(this.curl, curled ? 1 : 0, 9, dt);
    this.fly = damp(this.fly, this.alt > 0.15 && !this.cling && !this.onSurface ? 1 : 0, 7, dt);
    this.attackT = Math.max(0, this.attackT - dt / 0.45);
    const g = this.model.group;
    if (this.cling) {
      g.position.copy(this.pos);
      g.quaternion.copy(this.clingQ);
    } else {
      this.syncHeight();
      g.position.copy(this.pos);
      g.rotation.set(0, this.yaw, 0);
    }
    const distP = Math.hypot(this.pos.x - ctx.player.pos.x, this.pos.z - ctx.player.pos.z);
    this.model.group.visible = distP < (125 + this.def.lengthUnits * 10) * this.world.drawScale; // とても遠い虫は、まるごと描かない
    // 歩いた距離（体の大きさで割る）。脚の動きをこれに合わせるので、足がすべらない
    const scale = this.def.size * this.indiv.size;
    const stepLen = Math.hypot(this.pos.x - this.prevX, this.pos.z - this.prevZ);
    if (stepLen < 3 * scale + 2) this.gait += stepLen / scale; // 置きなおし（ワープ）は数えない
    this.prevX = this.pos.x;
    this.prevZ = this.pos.z;
    // 近くの小人を、頭や体で追う（眠っているとき・乗られているときは見ない）
    let lookWant = 0;
    if (!this.isAsleep && this.faintT <= 0 && ctx.player.mount !== this && distP < 9 + this.def.lengthUnits * 2.5) {
      let d = Math.atan2(ctx.player.pos.x - this.pos.x, ctx.player.pos.z - this.pos.z) - this.yaw;
      d = ((d + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      if (Math.abs(d) < 2.2) lookWant = clamp(d, -1.1, 1.1);
    }
    this.lookA += (lookWant - this.lookA) * Math.min(1, dt * 5);
    this.model.pose({
      gait: this.gait,
      look: this.lookA,
      carry: this.carrying,
      curl: this.curl,
      time: ctx.time + this.home.x,
      moving: this.moving,
      eating: this.isEating,
      asleep: this.isAsleep || this.faintT > 0,
      fly: this.fly,
      roll: this.rolling ? this.rollAngle : 0,
      charging: this.state === 'chase' && !this.tamed && !!this.def.retaliate,
      attack: Math.sin(Math.PI * (1 - this.attackT)), // 0→1→0 と動く
    });
  }
}
