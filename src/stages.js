// ステージ（箱）の行き来。公園の箱と南の箱は、土管でつながっている。
// 土管の口の奥へ歩いて入ると、画面が暗くなって、もう一方の箱の土管から出てくる。
// 仲間（ついてきている虫）もいっしょに移る。「待機」を言いつけた仲間は、その場に残る。
import * as THREE from 'three';
import { DOORS, BIOME, heightAt } from './world.js';

const FADE_OUT = 0.45; // 暗くなる秒数
const FADE_IN = 0.55; // 明るくなる秒数

export const STAGE_NAMES = { park: '公園の箱', tropic: BIOME.name };

export class Stages {
  constructor(scene, world, player, rig) {
    this.world = world;
    this.player = player;
    this.rig = rig;
    this.phase = null; // null（ふだん）／ 'out'（暗くなる）／ 'in'（明るくなる）
    this.t = 0;
    this.cool = 0; // 出てきた直後に、すぐ戻ってしまわないための待ち時間
    this.going = null; // 向かっている入口
    this.events = []; // { kind: 'arrive', stage }
    this.fadeEl = typeof document !== 'undefined' ? document.getElementById('fade') : null;
    // 土管の口の上に浮かぶ、青緑の目印
    const geo = new THREE.OctahedronGeometry(0.5, 0);
    this.markers = Object.values(DOORS).map((d) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x7fe8d0, transparent: true, opacity: 0.9 }));
      m.position.set(d.x, heightAt(d.x, d.z) + 11.5, d.z);
      scene.add(m);
      return { door: d, mesh: m };
    });
  }

  /** いま居る箱（'park' か 'tropic'） */
  get current() {
    const p = this.player.mount ? this.player.mount.pos : this.player.pos;
    return p.x > 300 ? 'tropic' : 'park';
  }

  /** 近くにある土管（案内を出すために使う）。なければ null */
  nearDoor() {
    const p = this.player.mount ? this.player.mount.pos : this.player.pos;
    for (const d of Object.values(DOORS)) if (Math.hypot(p.x - d.x, p.z - d.z) < 11) return d;
    return null;
  }

  /** 画面を、一瞬ちらつかせる（物語がはじまるときの演出） */
  flicker() {
    if (!this.fadeEl) return;
    this.fadeEl.classList.remove('flick');
    void this.fadeEl.offsetWidth; // アニメーションを、はじめからやりなおす
    this.fadeEl.classList.add('flick');
  }

  setFade(v) {
    if (this.fadeEl) this.fadeEl.style.opacity = String(Math.max(0, Math.min(1, v)));
  }

  /** 入口 door に入ったことにして、移動をはじめる（テストからも呼べる） */
  go(door) {
    if (this.phase) return;
    this.going = door;
    this.phase = 'out';
    this.t = 0;
  }

  update(dt, time) {
    for (const m of this.markers) {
      m.mesh.position.y = heightAt(m.door.x, m.door.z) + 11.5 + Math.sin(time * 2 + m.door.x) * 0.3;
      m.mesh.rotation.y = time * 1.4;
    }
    if (this.phase === 'out') {
      this.t += dt / FADE_OUT;
      this.setFade(this.t);
      if (this.t >= 1) {
        this.teleport(this.going);
        this.phase = 'in';
        this.t = 0;
      }
      return;
    }
    if (this.phase === 'in') {
      this.t += dt / FADE_IN;
      this.setFade(1 - this.t);
      if (this.t >= 1) {
        this.phase = null;
        this.setFade(0);
      }
      return;
    }
    this.cool = Math.max(0, this.cool - dt);
    if (this.cool > 0) return;
    const pl = this.player;
    if (pl.mount && (pl.mount.alt > 3 || pl.mount.cling)) return; // 高く飛んでいる・木につかまっているときは入れない
    const p = pl.mount ? pl.mount.pos : pl.pos;
    for (const d of Object.values(DOORS)) {
      if (Math.hypot(p.x - d.trigger.x, p.z - d.trigger.z) < d.trigger.r) {
        this.go(d);
        return;
      }
    }
  }

  /** もう一方の箱の土管の前へ、小人（乗っている虫）と、ついてきている仲間を移す */
  teleport(door) {
    const to = DOORS[door.to];
    const pl = this.player;
    const x = to.arrive.x;
    const z = to.arrive.z;
    const y = heightAt(x, z);
    const mount = pl.mount;
    if (mount) {
      mount.pos.set(x, y, z);
      mount.alt = 0;
      mount.altVel = 0;
      mount.speedNow = 0;
      mount.yaw = Math.atan2(to.fx, to.fz);
      mount.arc = null;
    }
    pl.pos.set(x, y, z);
    pl.yaw = Math.atan2(to.fx, to.fz);
    if (pl.vel && pl.vel.set) pl.vel.set(0, 0, 0);
    // 仲間：ついてきているもの（待機でなく、乗っていないもの）を、まわりに並べる
    let i = 0;
    for (const b of this.allies || []) {
      if (!b.tamed || b.order === 'stay' || b === mount || b.faintT > 0) continue;
      const a = (i++ / 6) * Math.PI * 2;
      const r = 3 + Math.floor(i / 6) * 2.5;
      const bx = x + to.fx * 2 + Math.cos(a) * r;
      const bz = z + to.fz * 2 + Math.sin(a) * r;
      b.pos.set(bx, heightAt(bx, bz), bz);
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
    // カメラは、出てきた土管から、箱の中心のほうを向ける
    this.rig.yaw = Math.atan2(-to.fx, -to.fz);
    this.rig.ready = false;
    this.cool = 1.5;
    this.events.push({ kind: 'arrive', stage: door.to });
  }
}
