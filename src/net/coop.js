// 通信プレイ（2人）：ホストが世界を動かし、ゲストはホストの世界に入って遊ぶ。
//   ホスト … いつもどおり遊ぶ。ゲストの小人を「もう1人の主人公」として扱い、虫・素材・建築を動かして、結果をゲストに送る。
//   ゲスト … 自分の小人だけを動かす。虫などは、ホストから届いた状態を映すだけ（puppet）。
//            道具・餌・拾う・建てるなどの操作は、ホストに送って、ホストの世界で実行してもらう。
// サーバーはない。2人のブラウザを直接つなぐ（link.js）。ホスト側の画面を止めると、ゲスト側も止まる。
import * as THREE from 'three';
import { Link } from './link.js';
import { Player } from '../player.js';
import { Inventory } from '../inventory.js';
import { Tools } from '../tools.js';
import { getTamingMethod } from '../taming/index.js';
import { PIECES } from '../build.js';
import { sanitizeGrowth } from '../growth.js';

const VERSION = 1;
const HERO_INTERVAL = 1 / 15; // 小人の位置を送る間隔
const SNAP_INTERVAL = 1 / 10; // 虫の状態を送る間隔
const FULL_EVERY = 3; // この秒数ごとに、変わっていない虫も送りなおす
const NEAR = 260; // 小人からこの距離（東西＋南北）までの虫を送る
const TIMEOUT = 9; // この秒数、何も届かなければ、切れたと見なす

// 虫の状態を、短い配列にして送る
const F = { tamed: 1, dead: 2, pend: 4, rolling: 8, shelled: 16, moving: 32, hidden: 64, cling: 128, hostRide: 256, guestRide: 512, stay: 1024, guestOwn: 2048 };
const q = (v, k) => Math.round(v * k) / k;

const STATE_CODES = ['idle', 'walk', 'curl', 'charge', 'chase', 'return', 'flee'];

export class Coop {
  constructor(g) {
    this.g = g; // { scene, world, player, bugs, pickups, harvest, builder, tools, inventory, env, ctx, hud, stages, rig, state }
    this.role = null; // 'host' / 'guest'
    this.link = null;
    this.connected = false;
    this.status = 'つながっていません';
    this.onStatus = null;
    this.peer = null; // 相手の小人（見た目だけ。ホスト側では、ゲストの小人そのもの）
    this.peerTarget = new THREE.Vector3();
    this.peerMode = 'ground';
    this.peerSwing = 0;
    this.peerHeld = null;
    this.peerMount = null;
    this.mountTarget = null;
    this.clockHero = 0;
    this.clockSnap = 0;
    this.clockEnv = 0;
    this.clockHarvest = 0;
    this.sinceFull = 0;
    this.lastSent = new Map();
    this.sentMount = -1;
    this.lastRecv = 0;
    this.pickedWait = new Map();
    this.fxQueue = [];
    this.stats = { snapBugs: 0 };
    this.marker = null;
  }

  get isGuest() {
    return this.role === 'guest' && this.connected;
  }

  get isHost() {
    return this.role === 'host' && this.connected;
  }

  setStatus(text) {
    this.status = text;
    if (this.onStatus) this.onStatus(text);
  }

  // ---------------- つなぐ・切る ----------------
  makeLink(useStun) {
    const link = new Link({ useStun });
    link.onopen = () => this.opened();
    link.onclose = () => this.closed('通信が切れました');
    link.onmessage = (m) => this.handle(m);
    this.link = link;
    return link;
  }

  /** ホスト：部屋をつくる。ゲストに送る合言葉を返す */
  async startHost(useStun = true) {
    this.leave(true);
    this.role = 'host';
    const code = await this.makeLink(useStun).host();
    this.setStatus('合言葉を友だちに送って、返事をもらってください');
    return code;
  }

  async finishHost(answerCode) {
    if (!this.link || this.role !== 'host') throw new Error('先に「部屋をつくる」を押してください');
    await this.link.accept(answerCode);
    this.setStatus('つないでいます…');
  }

  /** ゲスト：ホストの合言葉から、返事の合言葉を作る */
  async startGuest(hostCode, useStun = true) {
    this.leave(true);
    this.role = 'guest';
    const code = await this.makeLink(useStun).join(hostCode);
    this.setStatus('返事の合言葉を、ホストに送ってください');
    return code;
  }

  send(msg) {
    return this.connected && this.link ? this.link.send(msg) : false;
  }

  leave(quiet = false) {
    if (this.link) {
      try {
        this.send({ t: 'bye' });
      } catch {
        /* 切れている */
      }
      const link = this.link;
      this.link = null;
      link.onclose = null;
      link.close();
    }
    if (this.connected) this.teardown(quiet ? null : '通信をやめました');
    this.role = null;
    if (!quiet) this.setStatus('つながっていません');
  }

  closed(text) {
    if (!this.connected) return;
    this.link = null;
    this.teardown(text);
    this.setStatus(text);
  }

  opened() {
    const g = this.g;
    this.connected = true;
    this.lastRecv = performance.now();
    this.lastSent.clear();
    this.sinceFull = 99;
    this.sentMount = -1;
    this.makePeer();
    if (this.role === 'host') {
      this.guestInv = new Inventory();
      this.guestTools = new Tools(g.scene, g.world, g.pickups, g.harvest);
      this.guestCtx = { ...g.ctx, player: this.peer, inventory: this.guestInv };
      // ゲストの小人が襲われたら、ゲストに知らせる（ダメージの計算は、ゲスト側の小人が行う）
      this.peer.hurt = (amount, dx, dz) => this.send({ t: 'hurt', a: amount, dx, dz });
      g.bugs.guestHero = this.peer;
      g.pickups.onNet = (m) => this.send({ t: 'pk', ...m });
      g.builder.onNet = (m) => this.send({ t: 'bd', ...m });
      this.send({ t: 'hello', v: VERSION, nb: g.bugs.list.length, nh: g.harvest.nodes.length, np: g.pickups.list.filter((it) => !it.once).length });
      this.sendBuilt();
      this.sendPickupsFull();
      this.sendEnv();
      this.setStatus('ゲストがつながりました');
      g.hud.toast('ゲストがつながった！ いっしょに遊べます', 'good');
    } else {
      this.setStatus('ホストにつながりました');
    }
  }

  /** 相手の小人（見た目）をつくる。頭の上に、目印の三角をつける */
  makePeer() {
    const g = this.g;
    this.peer = new Player(g.scene, g.world);
    this.peer.pos.set(0, g.world.heightAt(0, 0), 0);
    this.peerTarget.copy(this.peer.pos);
    const color = this.role === 'host' ? 0x6ec6ff : 0xffc247; // ゲストは青、ホストは黄色
    const marker = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 4), new THREE.MeshBasicMaterial({ color }));
    marker.rotation.x = Math.PI;
    marker.position.y = 1.95;
    this.peer.group.add(marker);
    this.marker = marker;
  }

  /** つながりを切ったあとの片づけ */
  teardown(text) {
    const g = this.g;
    const wasHost = this.role === 'host';
    this.connected = false;
    if (this.peer) {
      if (wasHost && this.peer.mount) {
        this.peer.mount.setMounted(false);
        this.peer.mount = null;
      }
      g.scene.remove(this.peer.group);
      this.peer = null;
    }
    if (wasHost) {
      g.bugs.guestHero = null;
      g.pickups.onNet = null;
      g.builder.onNet = null;
      for (const b of g.bugs.list) if (b.owner === 'guest') b.owner = 'host';
      this.guestTools = null;
    } else if (this.role === 'guest') {
      // ゲストは、ホストの世界の写しになっているので、記録をこわさないよう、読みこみ直す
      g.state.noSave = true;
      if (text) g.hud.toast(`${text}。もう一度はじめから読みこみます`, 'bad');
      setTimeout(() => location.reload(), 2500);
      return;
    }
    if (text) g.hud.toast(text);
  }

  // ---------------- 毎フレーム ----------------
  update(dt) {
    if (!this.connected) return;
    const g = this.g;
    const now = performance.now();
    if ((now - this.lastRecv) / 1000 > TIMEOUT) {
      this.closed('相手からの返事がなくなりました');
      return;
    }
    // 相手の小人を、届いた位置へなめらかに動かす
    const peer = this.peer;
    const k = Math.min(1, dt * 18);
    peer.pos.lerp(this.peerTarget, k);
    if (this.peerSwing > 0) {
      peer.swingT = 0.32;
      this.peerSwing = 0;
    }
    peer.animate(dt, this.peerMode);
    if (this.marker) this.marker.rotation.y += dt * 2.4;
    const m = this.role === 'host' ? peer.mount : null;
    if (m && this.mountTarget) {
      const t = this.mountTarget;
      const kk = Math.min(1, dt * 16);
      m.pos.x += (t.x - m.pos.x) * kk;
      m.pos.z += (t.z - m.pos.z) * kk;
      m.pos.y += (t.y - m.pos.y) * kk;
      m.yaw = t.yaw;
      m.alt = t.alt;
      m.moving = t.moving;
      m.speedNow = t.speedNow;
      m.rolling = t.rolling;
      m.rollAngle = t.rollAngle;
      m.shelled = t.shelled;
      if (t.cling) {
        m.cling = m.cling || { puppet: true };
        m.clingQ.set(t.q[0], t.q[1], t.q[2], t.q[3]);
      } else m.cling = null;
    }
    if (this.role === 'host') {
      this.guestCtx.time = g.ctx.time;
      this.guestTools.update(dt, this.guestCtx);
      for (const ev of this.guestTools.events) this.fxQueue.push(ev.type);
      this.guestTools.events.length = 0;
      this.flushFx();
    }

    this.clockHero += dt;
    if (this.clockHero >= HERO_INTERVAL) {
      this.clockHero = 0;
      this.sendHero();
    }
    if (this.role === 'guest') this.watchMount();
    if (this.role === 'host') {
      this.clockSnap += dt;
      this.sinceFull += dt;
      if (this.clockSnap >= SNAP_INTERVAL) {
        this.clockSnap = 0;
        this.sendBugs();
      }
      this.clockEnv += dt;
      if (this.clockEnv >= 0.5) {
        this.clockEnv = 0;
        this.sendEnv();
      }
      this.clockHarvest += dt;
      if (this.clockHarvest >= 1) {
        this.clockHarvest = 0;
        this.sendHarvest();
      }
    }
  }

  flushFx() {
    if (!this.fxQueue.length) return;
    this.send({ t: 'fx', k: [...new Set(this.fxQueue)] });
    this.fxQueue.length = 0;
  }

  // ---------------- 小人 ----------------
  sendHero() {
    const g = this.g;
    const p = g.player;
    const mount = p.mount;
    const msg = {
      t: 'h',
      x: q(p.pos.x, 100),
      y: q(p.pos.y, 100),
      z: q(p.pos.z, 100),
      yaw: q(p.yaw, 100),
      mode: mount ? (mount.rolling ? 'ground' : 'ride') : p.onGround && !p.mantle ? 'ground' : 'air',
      hs: q(p.hSpeed, 10),
      sw: p.swingT > 0.25 ? 1 : 0,
      held: mount ? null : g.tools.equipped,
    };
    if (this.role === 'guest' && mount) {
      msg.mt = g.bugs.list.indexOf(mount);
      msg.mp = [q(mount.pos.x, 100), q(mount.pos.y, 100), q(mount.pos.z, 100), q(mount.yaw, 100), q(mount.alt, 100), mount.moving ? 1 : 0, q(mount.speedNow, 100), mount.rolling ? 1 : 0, q(mount.rollAngle, 100), mount.shelled ? 1 : 0, mount.cling ? 1 : 0, q(mount.clingQ.x, 1000), q(mount.clingQ.y, 1000), q(mount.clingQ.z, 1000), q(mount.clingQ.w, 1000)];
    }
    this.send(msg);
  }

  onHero(m) {
    this.peerTarget.set(m.x, m.y, m.z);
    if (this.peer.pos.distanceTo(this.peerTarget) > 12) this.peer.pos.copy(this.peerTarget); // ワープ（土管など）
    this.peer.yaw = m.yaw;
    this.peer.hSpeed = m.hs;
    this.peerMode = m.mode;
    if (m.sw) this.peerSwing = 1;
    if (m.held !== this.peerHeld) {
      this.peerHeld = m.held;
      this.peer.setHeld(m.held);
    }
    if (this.role === 'host') {
      this.peer.onGround = m.mode !== 'air';
      if (m.mp && this.peer.mount && this.g.bugs.list.indexOf(this.peer.mount) === m.mt) {
        const a = m.mp;
        this.mountTarget = { x: a[0], y: a[1], z: a[2], yaw: a[3], alt: a[4], moving: !!a[5], speedNow: a[6], rolling: !!a[7], rollAngle: a[8], shelled: !!a[9], cling: !!a[10], q: [a[11], a[12], a[13], a[14]] };
      }
    }
  }

  /** ゲスト：虫に乗った・降りたを、ホストに知らせる */
  watchMount() {
    const g = this.g;
    const mi = g.player.mount ? g.bugs.list.indexOf(g.player.mount) : -1;
    if (mi === this.sentMount) return;
    // 降りた虫は、いまの場所を「ホストの位置」として覚えておく（古い位置に引きもどされないように）
    const old = this.sentMount >= 0 ? g.bugs.list[this.sentMount] : null;
    if (old && mi < 0) old.net = { x: old.pos.x, y: old.pos.y, z: old.pos.z, yaw: old.yaw };
    this.sentMount = mi;
    this.send(mi >= 0 ? { t: 'ride', i: mi } : { t: 'dismount' });
  }

  // ---------------- 虫（ホスト → ゲスト）----------------
  encodeBug(b, i) {
    const peerMount = this.peer && this.peer.mount === b;
    const hostMount = this.g.player.mount === b;
    let flags = 0;
    if (b.tamed) flags |= F.tamed;
    if (b.dead) flags |= F.dead;
    if (b.pendingTame) flags |= F.pend;
    if (b.rolling) flags |= F.rolling;
    if (b.shelled) flags |= F.shelled;
    if (b.moving) flags |= F.moving;
    if (b.dayHidden) flags |= F.hidden;
    if (b.cling) flags |= F.cling;
    if (hostMount) flags |= F.hostRide;
    if (peerMount) flags |= F.guestRide;
    if (b.order === 'stay') flags |= F.stay;
    if (b.owner === 'guest') flags |= F.guestOwn;
    const gr = b.tamed ? [b.growth.level, b.growth.exp, b.growth.points, b.growth.alloc.hp, b.growth.alloc.pow, b.growth.alloc.spd] : 0;
    const cq = b.cling ? [q(b.clingQ.x, 1000), q(b.clingQ.y, 1000), q(b.clingQ.z, 1000), q(b.clingQ.w, 1000)] : 0;
    return [i, q(b.pos.x, 100), q(b.pos.y, 100), q(b.pos.z, 100), q(b.yaw, 100), q(b.alt, 100), q(b.hp, 10), flags, STATE_CODES.indexOf(b.state), q(b.trust, 100), q(b.sleepTimer, 10), q(b.stun, 100), q(b.eatTimer, 100), q(b.faintT, 10), q(b.trapTimer, 10), q(b.attackT, 100), q(b.speedNow, 100), q(b.rollAngle, 100), gr, cq];
  }

  sendBugs() {
    const g = this.g;
    const full = this.sinceFull >= FULL_EVERY;
    if (full) this.sinceFull = 0;
    const heroes = [g.player, this.peer];
    const out = [];
    g.bugs.list.forEach((b, i) => {
      let near = b.tamed || b.mounted;
      if (!near) {
        for (const h of heroes) {
          if (Math.abs(b.pos.x - h.pos.x) + Math.abs(b.pos.z - h.pos.z) < NEAR) {
            near = true;
            break;
          }
        }
      }
      if (!near && !full) return; // 遠い虫は、ときどき送りなおすだけ
      const arr = this.encodeBug(b, i);
      const key = JSON.stringify(arr);
      if (!full && this.lastSent.get(i) === key) return;
      this.lastSent.set(i, key);
      out.push(arr);
    });
    this.stats.snapBugs = out.length;
    // 大きくなりすぎないよう、100匹ずつに分けて送る
    for (let s = 0; s < out.length; s += 100) this.send({ t: 'b', d: out.slice(s, s + 100) });
  }

  onBugs(m) {
    const g = this.g;
    for (const a of m.d) {
      const b = g.bugs.list[a[0]];
      if (!b) continue;
      const flags = a[7];
      const mine = g.player.mount === b; // 自分が乗っている虫は、自分の動きが正しい
      b.puppet = true;
      if (!mine) {
        b.net = { x: a[1], y: a[2], z: a[3], yaw: a[4] };
        b.alt = a[5];
        b.moving = !!(flags & F.moving);
        b.speedNow = a[16];
        b.rolling = !!(flags & F.rolling);
        b.rollAngle = a[17];
        b.shelled = !!(flags & F.shelled);
        if (flags & F.cling) {
          b.cling = b.cling || { puppet: true };
          if (a[19]) b.clingQ.set(a[19][0], a[19][1], a[19][2], a[19][3]);
        } else b.cling = null;
      }
      if (b.firstNet !== true) {
        b.firstNet = true;
        if (!mine) {
          b.pos.set(a[1], a[2], a[3]);
          b.yaw = a[4];
          b.prevX = a[1];
          b.prevZ = a[3];
        }
      }
      b.hp = a[6];
      b.tamed = !!(flags & F.tamed);
      b.dead = !!(flags & F.dead);
      b.pendingTame = !!(flags & F.pend);
      b.dayHidden = !!(flags & F.hidden);
      b.order = flags & F.stay ? 'stay' : 'follow';
      b.owner = flags & F.guestOwn ? 'guest' : 'host';
      b.occupied = !!(flags & F.hostRide) || (!!(flags & F.guestRide) && !mine);
      b.state = STATE_CODES[a[8]] || 'idle';
      b.trust = a[9];
      b.sleepTimer = a[10];
      b.stun = a[11];
      b.eatTimer = a[12];
      b.faintT = a[13];
      b.trapTimer = a[14];
      if (a[15] > b.attackT) b.attackT = a[15];
      if (a[18]) b.growth = sanitizeGrowth({ level: a[18][0], exp: a[18][1], points: a[18][2], alloc: { hp: a[18][3], pow: a[18][4], spd: a[18][5] } });
    }
  }

  /** ホスト：虫に起きた出来事（仲間になった・倒したなど）を、ゲストにも伝える */
  relayBugEvents(i, events) {
    if (!this.isHost || !events.length) return;
    this.send({ t: 'bev', i, e: [...events] });
  }

  // ---------------- 素材・建築・畑・天気（ホスト → ゲスト）----------------
  sendBuilt() {
    this.send({ t: 'bd', k: 'all', list: this.g.builder.placed.map((it) => ({ id: it.id, x: it.x, z: it.z, yaw: it.yaw })) });
  }

  sendPickupsFull() {
    const pk = this.g.pickups;
    this.send({
      t: 'pk',
      k: 'full',
      taken: pk.list.filter((it) => it.taken && !it.once).map((it) => it.uid),
      dyn: pk.list.filter((it) => it.once && !it.taken).map((it) => ({ u: it.uid, id: it.id, x: it.x, z: it.z })),
    });
  }

  sendEnv() {
    const e = this.g.env;
    this.send({ t: 'env', c: q(e.clock, 1000), r: e.raining ? 1 : 0 });
  }

  sendHarvest() {
    const codes = this.g.harvest.nodes.map((n) => (n.type !== 'mushroom' ? 0 : { up: 0, falling: 1, gone: 2, growing: 3 }[n.state] ?? 0));
    this.send({ t: 'hv', c: codes.join('') });
  }

  onPickups(m) {
    const pk = this.g.pickups;
    if (m.k === 'full') {
      const taken = new Set(m.taken);
      const dyn = new Map(m.dyn.map((d) => [d.u, d]));
      for (const it of [...pk.list]) {
        if (it.once) {
          if (!dyn.has(it.uid)) pk.remove(it);
          continue;
        }
        it.taken = taken.has(it.uid);
        it.group.visible = !it.taken;
      }
      for (const d of m.dyn) pk.spawnRemote(d.u, d.id, d.x, d.z);
    } else if (m.k === 'take') {
      const it = pk.byUid(m.u);
      if (!it) return;
      it.taken = true;
      it.group.visible = false;
      if (it.once) pk.remove(it);
    } else if (m.k === 'back') {
      const it = pk.byUid(m.u);
      if (it) {
        it.taken = false;
        it.group.visible = true;
        it.grow = 0;
      }
    } else if (m.k === 'drop') pk.spawnRemote(m.u, m.id, m.x, m.z);
    else if (m.k === 'remove') {
      const it = pk.byUid(m.u);
      if (it) pk.remove(it);
    }
  }

  onBuilt(m) {
    const b = this.g.builder;
    if (m.k === 'all') {
      const dummy = new Inventory();
      for (const it of [...b.placed]) b.remove(it, { inventory: dummy });
      for (const r of m.list) if (PIECES[r.id]) b.add(r.id, r.x, r.z, r.yaw);
      b.events.length = 0;
    } else if (m.k === 'add') {
      if (PIECES[m.id]) b.add(m.id, m.x, m.z, m.yaw);
    } else if (m.k === 'del') {
      const it = b.placed[m.i];
      if (it) {
        b.remove(it, { inventory: new Inventory() });
        b.events.length = 0;
      }
    }
  }

  onHarvest(m) {
    const h = this.g.harvest;
    const world = this.g.world;
    h.nodes.forEach((n, i) => {
      if (n.type !== 'mushroom') return;
      const code = Number(m.c[i] || 0);
      const here = n.state;
      const dropCollider = () => {
        const ci = world.colliders.indexOf(n.collider);
        if (ci >= 0) world.colliders.splice(ci, 1);
      };
      if (code === 1 && here === 'up') {
        n.state = 'falling';
        n.t = 0;
        dropCollider();
      } else if (code === 2 && (here === 'up' || here === 'growing')) {
        n.state = 'gone';
        n.t = 0;
        n.mesh.visible = false;
        dropCollider();
      } else if (code === 3 && (here === 'gone' || here === 'up')) {
        n.state = 'growing';
        n.t = 0;
        n.mesh.visible = true;
        n.mesh.quaternion.copy(n.baseQ);
        n.mesh.scale.setScalar(0.01);
        dropCollider();
      } else if (code === 0 && here === 'gone') {
        n.state = 'growing';
        n.t = 0;
        n.mesh.visible = true;
        n.mesh.quaternion.copy(n.baseQ);
        n.mesh.scale.setScalar(0.01);
      }
    });
  }

  // ---------------- ゲストの操作（ゲスト → ホスト）----------------
  /** ゲスト：道具を使う（ホストの世界で実行してもらう） */
  guestUse(yaw) {
    const g = this.g;
    const tools = g.tools;
    if (tools.cooldown > 0) return;
    const p = g.player;
    let id = tools.equipped;
    if (id && g.inventory.count(id) <= 0) {
      tools.equipped = null;
      id = null;
    }
    tools.cooldown = p.isMounted ? (p.mount.def.attack ? p.mount.def.attack.cooldown : 0.5) : id === 'pebble' || id === 'sporeBag' ? 0.45 : id ? 0.55 : 0.42;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    if (p.isMounted) {
      if (p.mount.def.attack && !p.mount.cling) p.mount.attackT = 1;
    } else p.swing(fx, fz);
    this.send({ t: 'use', yaw, tool: id, inv: g.inventory.snapshot() });
  }

  /** ゲスト：餌をあげる */
  guestFeed(bug) {
    const g = this.g;
    this.send({ t: 'feed', i: g.bugs.list.indexOf(bug), inv: g.inventory.snapshot() });
    return true;
  }

  /** ゲスト：素材を拾う（早い者がち。ホストが決める） */
  guestPick(item) {
    this.send({ t: 'pick', u: item.uid });
    item.taken = true;
    item.group.visible = false;
  }

  guestBuild() {
    const g = this.g;
    const b = g.builder;
    if (!b.active) return;
    if (!b.ok) {
      b.events.push({ type: 'blocked', reason: b.reason });
      return;
    }
    const id = b.pieceId;
    for (const [item, n] of Object.entries(PIECES[id].needs)) g.inventory.remove(item, n);
    this.send({ t: 'build', id, x: b.spot.x, z: b.spot.z, yaw: b.spot.yaw });
    b.events.push({ type: 'placed', item: { def: PIECES[id] } });
  }

  guestUnbuild(item) {
    const g = this.g;
    const i = g.builder.placed.indexOf(item);
    if (i < 0) return;
    for (const [id, n] of Object.entries(item.def.needs)) g.inventory.add(id, n);
    this.send({ t: 'unbuild', i });
    g.builder.events.push({ type: 'removed', item });
  }

  noteOrder(bug) {
    if (!this.isGuest) return;
    this.send({ t: 'order', i: this.g.bugs.list.indexOf(bug), o: bug.order });
  }

  noteWhistle() {
    if (this.isGuest) this.send({ t: 'whistle' });
  }

  noteDown() {
    if (this.isGuest) this.send({ t: 'down' });
  }

  noteStage(x, z, fx, fz) {
    if (this.isGuest) this.send({ t: 'stage', x, z, fx, fz });
  }

  // ---------------- 届いた知らせの処理 ----------------
  handle(m) {
    this.lastRecv = performance.now();
    const g = this.g;
    switch (m.t) {
      case 'bye':
        this.closed('相手が通信をやめました');
        break;
      case 'h':
        if (this.peer) this.onHero(m);
        break;
      case 'ping':
        break;
      default:
        if (this.role === 'host') this.handleAsHost(m);
        else this.handleAsGuest(m, g);
    }
  }

  handleAsGuest(m, g) {
    switch (m.t) {
      case 'hello': {
        const mine = { nb: g.bugs.list.length, nh: g.harvest.nodes.length, np: g.pickups.list.filter((it) => !it.once).length };
        if (m.v !== VERSION || m.nb !== mine.nb || m.nh !== mine.nh || m.np !== mine.np) {
          g.hud.toast('ホストとゲームの版がちがうので、つなげません。同じ版のページを開いてください', 'bad');
          this.leave();
          return;
        }
        this.enterGuestMode();
        break;
      }
      case 'b':
        this.onBugs(m);
        break;
      case 'bev': {
        const b = g.bugs.list[m.i];
        if (b) for (const e of m.e) b.events.push(e);
        break;
      }
      case 'pk':
        this.onPickups(m);
        break;
      case 'bd':
        this.onBuilt(m);
        break;
      case 'hv':
        this.onHarvest(m);
        break;
      case 'env':
        g.env.clock = m.c;
        if (!!m.r !== g.env.raining) g.env.setRain(!!m.r);
        break;
      case 'res':
        g.inventory.applyDelta(m.d);
        break;
      case 'pickno':
        g.inventory.remove(m.id, 1);
        g.hud.toast('それは、先にホストが拾っていた');
        break;
      case 'noride':
        if (g.player.mount && g.bugs.list.indexOf(g.player.mount) === m.i) {
          g.player.dismount();
          this.sentMount = -1;
        }
        g.hud.toast('その虫は、いま乗れない');
        break;
      case 'hurt':
        g.player.hurt(m.a, m.dx, m.dz);
        break;
      case 'fx':
        for (const k of m.k) if (['throw', 'swing', 'hit', 'puff', 'ram'].includes(k)) g.sfx.play(k);
        else if (k === 'horn') g.sfx.play('swing');
        break;
      default:
        break;
    }
  }

  /** ゲスト側を「ホストの世界を映す」状態にする */
  enterGuestMode() {
    const g = this.g;
    g.bugs.puppetMode = true;
    for (const b of g.bugs.list) {
      b.puppet = true;
      b.firstNet = false;
      b.cling = null;
      b.arc = null;
    }
    g.pickups.guestMode = true;
    g.pickups.collect = (it) => this.guestPick(it); // 拾うのは、ホストに決めてもらう
    g.env.auto = false;
    g.stages.allies = [];
    g.tools.updateRam = () => {}; // 転がる攻撃の当たりは、ホストが判定する
    g.state.noSave = true;
    // 前回の記録の仲間・建築は、ホストの世界の写しに置きかわる
    const dummy = new Inventory();
    for (const it of [...g.builder.placed]) g.builder.remove(it, { inventory: dummy });
    g.builder.events.length = 0;
    if (g.player.mount) g.player.dismount();
    this.setStatus('ホストの世界で遊んでいます（ゲストの記録は保存されません）');
    g.hud.toast('ホストの世界に入った。持ち物は、自分のものを使います（記録は保存されません）', 'good');
  }

  handleAsHost(m) {
    const g = this.g;
    const bugs = g.bugs.list;
    switch (m.t) {
      case 'use': {
        const gt = this.guestTools;
        this.guestInv.setAll(m.inv || {});
        const before = this.guestInv.snapshot();
        gt.equipped = m.tool || null;
        gt.cooldown = 0;
        gt.use(this.guestCtx, Number(m.yaw) || 0);
        this.replyInv(before);
        for (const ev of gt.events) this.fxQueue.push(ev.type);
        gt.events.length = 0;
        this.flushFx();
        break;
      }
      case 'feed': {
        const bug = bugs[m.i];
        if (!bug || bug.tamed) return;
        this.guestInv.setAll(m.inv || {});
        const before = this.guestInv.snapshot();
        const prev = bug.feeder;
        bug.feeder = 'guest';
        const ok = getTamingMethod(bug.def).perform(bug, this.guestCtx);
        if (!ok) bug.feeder = prev;
        this.replyInv(before);
        break;
      }
      case 'pick': {
        const it = g.pickups.byUid(m.u);
        if (it && !it.taken && !it.locked) g.pickups.collect(it, g.state.time);
        else if (it) this.send({ t: 'pickno', id: it.id }); // ホストが先に拾っていた
        break;
      }
      case 'ride': {
        const bug = bugs[m.i];
        if (!bug || !bug.tamed || bug.mounted || bug.dead || bug.faintT > 0) {
          this.send({ t: 'noride', i: m.i });
          return;
        }
        this.peer.mount = bug;
        bug.setMounted(true);
        this.mountTarget = null;
        break;
      }
      case 'dismount': {
        const bug = this.peer.mount;
        if (bug) bug.setMounted(false);
        this.peer.mount = null;
        this.mountTarget = null;
        break;
      }
      case 'order': {
        const bug = bugs[m.i];
        if (bug && bug.tamed && bug !== this.peer.mount) bug.setOrder(m.o === 'stay' ? 'stay' : 'follow');
        break;
      }
      case 'whistle':
        for (const b of bugs) if (b.tamed && b.owner === 'guest' && b !== this.peer.mount) b.setOrder('follow');
        break;
      case 'build': {
        const b = g.builder;
        if (!PIECES[m.id] || !Number.isFinite(m.x) || !Number.isFinite(m.z)) return;
        b.add(m.id, m.x, m.z, Number.isFinite(m.yaw) ? m.yaw : 0);
        g.hud.toast(`ゲストが${PIECES[m.id].name}を置いた`);
        break;
      }
      case 'unbuild': {
        const it = g.builder.placed[m.i];
        if (it) g.builder.remove(it, { inventory: new Inventory() });
        break;
      }
      case 'down':
        for (const b of bugs) if (b.isEnemy && b.state === 'chase') b.state = 'return';
        break;
      case 'stage':
        this.moveGuestAllies(m);
        break;
      default:
        break;
    }
  }

  /** ホスト：ゲストが土管を通ったとき、ゲストのついてきている仲間も、同じ場所へ移す */
  moveGuestAllies(m) {
    if (![m.x, m.z, m.fx, m.fz].every(Number.isFinite)) return;
    const g = this.g;
    let i = 0;
    for (const b of g.bugs.list) {
      if (!b.tamed || b.owner !== 'guest' || b.order === 'stay' || b === this.peer.mount || b.faintT > 0) continue;
      const a = (i++ / 6) * Math.PI * 2;
      const r = 3 + Math.floor(i / 6) * 2.5;
      const bx = m.x + m.fx * 2 + Math.cos(a) * r;
      const bz = m.z + m.fz * 2 + Math.sin(a) * r;
      b.pos.set(bx, g.world.heightAt(bx, bz), bz);
      b.home.x = bx;
      b.home.z = bz;
      b.alt = 0;
      b.altVel = 0;
      b.prevX = bx;
      b.prevZ = bz;
      b.cling = null;
      b.arc = null;
      b.model.group.position.copy(b.pos);
    }
  }

  /** ホスト：操作の前と後で、ゲストの持ち物がどう変わったかを送る */
  replyInv(before) {
    const after = this.guestInv.snapshot();
    const d = {};
    for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const diff = (after[id] || 0) - (before[id] || 0);
      if (diff) d[id] = diff;
    }
    // ゲストは、投げた・しかけた分を先に引いてあるので、その分は足しもどす
    this.send({ t: 'res', d });
  }
}

