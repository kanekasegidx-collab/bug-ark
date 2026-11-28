// 素材の定義と、地面に落ちている素材（拾えるもの）
import * as THREE from 'three';
import { mulberry32, tint, mergeTinted, lowPolyMaterial } from './util.js';
import { makeLeafShapeGeometry, WORLD } from './world.js';

const svg = (inner) => `<svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;

/**
 * 素材の一覧。新しい素材を足すときは、ここに1つ追加する。
 * icon は持ち物の表示用（画像ファイルは使わず、SVGをコードで書いている）。
 */
export const ITEMS = {
  twig: {
    name: '枝',
    desc: '木の根元に多い。道具の材料になりそう。',
    icon: svg('<path d="M4 20 19 5M11 13l-1-6M14 10l6 1" fill="none" stroke="#7a5a3c" stroke-width="2.6" stroke-linecap="round"/>'),
  },
  pebble: {
    name: '石',
    desc: '小さな石。投げたり、道具にしたりできそう。',
    icon: svg('<path d="M4 15c0-5 4-9 9-9s8 3 8 7-3 6-9 6-8-1-8-4z" fill="#9a9c98"/><path d="M8 12c1-2 3-3 5-3" fill="none" stroke="#c9cac6" stroke-width="1.6" stroke-linecap="round"/>'),
  },
  leaf: {
    name: '葉っぱ',
    desc: 'やわらかい若葉。屋根や寝床に使えそう。',
    icon: svg('<path d="M5 19C4 10 10 4 20 4c0 10-5 16-15 15z" fill="#5fae4a"/><path d="M6 18 17 7" stroke="#3f8a3f" stroke-width="1.5" fill="none" stroke-linecap="round"/>'),
  },
  mushroom: {
    name: 'キノコ',
    desc: 'しめった場所に生える。胞子が取れるかもしれない。',
    icon: svg('<path d="M3 12c0-5 4-8 9-8s9 3 9 8z" fill="#c2553a"/><path d="M10 12h4l1 8H9z" fill="#eadfc6"/>'),
  },
  berry: {
    name: '木の実',
    desc: '甘い赤い実。虫の好物。',
    icon: svg('<circle cx="9" cy="14" r="5" fill="#c8323c"/><circle cx="15.5" cy="12" r="4.5" fill="#d9434b"/><path d="M12 8c0-3 2-5 5-5" fill="none" stroke="#3f8a3f" stroke-width="1.8" stroke-linecap="round"/>'),
  },
  // ---- ここから下は、クラフトで作るもの ----
  stick: {
    name: '棒',
    desc: '枝を束ねた棒。虫をたたいて気絶させる。何度でも使える。',
    crafted: true,
    icon: svg('<path d="M5 20 18 5" fill="none" stroke="#6b4a2c" stroke-width="4" stroke-linecap="round"/><path d="M8 15l4 3M11 11l4 3" fill="none" stroke="#c9b48a" stroke-width="1.6" stroke-linecap="round"/>'),
  },
  sporeBag: {
    name: '胞子袋',
    desc: 'キノコの胞子を葉っぱで包んだ袋。投げると眠りの煙が広がる。',
    crafted: true,
    icon: svg('<path d="M5 14c0-4 3-7 7-7s7 3 7 7-3 6-7 6-7-2-7-6z" fill="#5fae4a"/><path d="M9 7l3-4 3 4z" fill="#3f8a3f"/><circle cx="9.5" cy="13" r="1.3" fill="#c9a6e6"/><circle cx="14" cy="15.5" r="1.3" fill="#c9a6e6"/><circle cx="14.5" cy="11" r="1" fill="#c9a6e6"/>'),
  },
  trap: {
    name: '草の罠',
    desc: '葉っぱを輪にした罠。地面にしかけて、はなれて待つと、バッタがかかる。',
    crafted: true,
    icon: svg('<ellipse cx="12" cy="14" rx="8" ry="5" fill="none" stroke="#3f8a3f" stroke-width="3"/><path d="M12 14V4" stroke="#6b4a2c" stroke-width="2.4" stroke-linecap="round"/><path d="M12 5c3-2 5-1 6 1-2 1-4 1-6-1z" fill="#5fae4a"/>'),
  },
};

export const ITEM_ORDER = ['twig', 'pebble', 'leaf', 'mushroom', 'berry', 'stick', 'sporeBag', 'trap'];

/** クラフトのレシピ。新しい道具を足すときは、ここに1つ追加する。 */
export const RECIPES = [
  { id: 'stick', needs: { twig: 2 } },
  { id: 'sporeBag', needs: { mushroom: 2, leaf: 1 } },
  { id: 'trap', needs: { leaf: 2, twig: 1 } },
];

const itemMat = lowPolyMaterial({ side: THREE.DoubleSide });
const geoCache = {};

export function itemGeometry(id) {
  if (geoCache[id]) return geoCache[id];
  let geo;
  if (id === 'twig') {
    const main = new THREE.CylinderGeometry(0.05, 0.07, 1.1, 5);
    main.rotateZ(Math.PI / 2);
    const side = new THREE.CylinderGeometry(0.03, 0.045, 0.4, 5);
    side.rotateZ(0.9);
    side.translate(0.12, 0.14, 0);
    geo = mergeTinted([tint(main, 0x7a5a3c), tint(side, 0x8a6a48)]);
  } else if (id === 'pebble') {
    const g = new THREE.IcosahedronGeometry(0.3, 0);
    g.scale(1, 0.7, 0.9);
    geo = tint(g, 0x8a8c88, 0xb4b5b0);
  } else if (id === 'leaf') {
    const g = makeLeafShapeGeometry();
    g.scale(0.5, 1, 0.42);
    geo = tint(g, 0x5fae4a);
  } else if (id === 'mushroom') {
    const stem = new THREE.CylinderGeometry(0.07, 0.1, 0.32, 6);
    stem.translate(0, 0.16, 0);
    const cap = new THREE.SphereGeometry(0.25, 7, 3, 0, Math.PI * 2, 0, Math.PI / 2);
    cap.scale(1, 0.7, 1);
    cap.translate(0, 0.3, 0);
    geo = mergeTinted([tint(stem, 0xeadfc6), tint(cap, 0xa9442f, 0xd0633f)]);
  } else if (id === 'stick') {
    const shaft = new THREE.CylinderGeometry(0.05, 0.065, 1.15, 5);
    const wrap = new THREE.CylinderGeometry(0.075, 0.075, 0.2, 5);
    wrap.translate(0, -0.3, 0);
    geo = mergeTinted([tint(shaft, 0x6b4a2c, 0x8a6a48), tint(wrap, 0xc9b48a)]);
  } else if (id === 'trap') {
    const ring = new THREE.TorusGeometry(0.62, 0.09, 4, 9);
    ring.rotateX(Math.PI / 2);
    ring.translate(0, -0.28, 0);
    const peg = new THREE.CylinderGeometry(0.04, 0.05, 0.7, 5);
    peg.translate(0, 0.05, 0);
    const bait = new THREE.ConeGeometry(0.16, 0.3, 4);
    bait.translate(0, 0.5, 0);
    geo = mergeTinted([tint(ring, 0x3f8a3f, 0x74b84a), tint(peg, 0x6b4a2c), tint(bait, 0x7fc45c)]);
  } else if (id === 'sporeBag') {
    const bag = new THREE.IcosahedronGeometry(0.2, 1);
    bag.scale(1, 0.9, 1);
    const knot = new THREE.ConeGeometry(0.08, 0.16, 5);
    knot.translate(0, 0.24, 0);
    geo = mergeTinted([tint(bag, 0x4c9a48, 0x7fc45c), tint(knot, 0x3f8a3f)]);
  } else {
    const parts = [];
    for (const [x, y, z, r] of [[-0.12, 0.17, 0, 0.17], [0.13, 0.19, 0.04, 0.16], [0, 0.2, -0.15, 0.15]]) {
      const b = new THREE.IcosahedronGeometry(r, 1);
      b.translate(x, y, z);
      parts.push(tint(b, 0xb3262f, 0xe0474f));
    }
    const top = new THREE.ConeGeometry(0.09, 0.16, 5);
    top.translate(0, 0.42, -0.02);
    parts.push(tint(top, 0x3f8a3f));
    geo = mergeTinted(parts);
  }
  geoCache[id] = geo;
  return geo;
}

const ringGeo = new THREE.RingGeometry(0.42, 0.5, 20);
ringGeo.rotateX(-Math.PI / 2);
const ringMat = new THREE.MeshBasicMaterial({ color: 0xfff3b0, transparent: true, opacity: 0.55, depthWrite: false, fog: false });

const RESPAWN_SECONDS = 50;
const ITEM_SCALE = 1.15; // 草の中でも見つけやすいよう、少し大きめに表示する

export class Pickups {
  constructor(scene, world) {
    this.list = [];
    this.scene = scene;
    this.world = world;
    this.uidNext = 1; // 通信プレイで、同じ物を指すための番号（置いた順に同じになる）
    this.onNet = null; // 通信プレイ：変化を知らせる（ホスト側）
    this.guestMode = false; // 通信プレイ（ゲスト側）：生えなおしはホストの知らせに従う
    const rng = mulberry32(777);
    const t = WORLD.tree;
    const p = WORLD.puddle;
    const nearTree = (max) => (x, z) => Math.hypot(x - t.x, z - t.z) < max;
    const nearPuddle = (max) => (x, z) => Math.hypot(x - p.x, z - p.z) < max;

    // 最初の一歩で迷わないよう、スタート地点の近くに木の実を置く
    for (const [x, z] of [[3.5, 2.5], [-2.8, 4], [1.2, -4.6]]) this.spawn('berry', x, z, rng);
    const scatter = (id, count, opts) => {
      for (let i = 0; i < count; i++) {
        const s = world.findSpot(rng, { margin: 0.8, minR: 4, ...opts });
        this.spawn(id, s.x, s.z, rng);
      }
    };
    scatter('berry', 15);
    scatter('twig', 10, { test: nearTree(44) });
    scatter('mushroom', 5, { test: nearTree(40) });
    scatter('mushroom', 4, { test: nearPuddle(21) });
    scatter('pebble', 6, { test: nearPuddle(24) });
    scatter('pebble', 6);
    scatter('leaf', 12);
    // 広げた外側の公園にも、素材を置く（拾うと、一定時間でまた出てくる）。並びを変えないよう、あとから別の乱数で足す
    const wr = mulberry32(2718);
    const wild = (id, count) => {
      for (let i = 0; i < count; i++) {
        const s = world.findSpot(wr, { margin: 0.8, minR: WORLD.core + 4, maxR: WORLD.radius - 14 });
        this.spawn(id, s.x, s.z, wr);
      }
    };
    wild('berry', 50);
    wild('twig', 34);
    wild('leaf', 34);
    wild('pebble', 26);
    wild('mushroom', 16);
  }

  /** 投げて外れた石など、その場に1回だけ落ちている素材を置く（拾ったら、もう出てこない） */
  drop(id, x, z) {
    const it = this.spawn(id, x, z, (this.dropRng ||= mulberry32(31)));
    it.once = true;
    it.grow = 0;
    if (this.onNet) this.onNet({ k: 'drop', u: it.uid, id, x, z });
    return it;
  }

  spawn(id, x, z, rng) {
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(itemGeometry(id), itemMat);
    mesh.scale.setScalar(ITEM_SCALE);
    mesh.castShadow = true;
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.06;
    group.add(mesh, ring);
    const y = this.world.heightAt(x, z);
    group.position.set(x, y, z);
    this.scene.add(group);
    const it = { uid: this.uidNext++, id, x, z, y, group, mesh, ring, taken: false, respawnAt: 0, phase: rng() * 6, grow: 1, once: false };
    this.list.push(it);
    return it;
  }

  /** いちばん近い、拾える素材を返す（範囲内になければ null） */
  nearest(pos, range) {
    let best = null;
    let bestD = range;
    for (const it of this.list) {
      if (it.taken || it.locked) continue; // locked＝虫がかかっている罠（拾えない）
      const d = Math.hypot(it.x - pos.x, it.z - pos.z);
      if (d < bestD && Math.abs(it.y - pos.y) < 2.5) {
        bestD = d;
        best = it;
      }
    }
    return best;
  }

  /** 落ちている物を、拾わずに取りのぞく（こわれた罠など） */
  remove(it) {
    const i = this.list.indexOf(it);
    if (i < 0) return;
    this.scene.remove(it.group);
    this.list.splice(i, 1);
    if (this.onNet) this.onNet({ k: 'remove', u: it.uid });
  }

  /** 通信プレイ（ゲスト側）：ホストが置いた「落ちている物」を、同じ番号で置く */
  spawnRemote(u, id, x, z) {
    if (this.byUid(u)) return null;
    const it = this.spawn(id, x, z, (this.dropRng ||= mulberry32(31)));
    it.uid = u;
    it.once = true;
    it.grow = 0;
    return it;
  }

  byUid(u) {
    return this.list.find((it) => it.uid === u) || null;
  }

  collect(it, time) {
    it.taken = true;
    it.group.visible = false;
    it.respawnAt = time + RESPAWN_SECONDS;
    if (this.onNet) this.onNet({ k: 'take', u: it.uid });
    if (it.once) {
      this.scene.remove(it.group);
      this.list.splice(this.list.indexOf(it), 1);
    }
  }

  update(dt, time, focus, drawScale = 1) {
    const showR = 140 * drawScale; // これより遠い素材は描かない
    for (const it of this.list) {
      if (it.taken) {
        if (time >= it.respawnAt && !this.guestMode) {
          it.taken = false;
          it.group.visible = true;
          it.grow = 0;
          if (this.onNet) this.onNet({ k: 'back', u: it.uid });
        }
        continue;
      }
      if (focus) {
        const far = Math.abs(it.x - focus.x) + Math.abs(it.z - focus.z) > showR * 1.4 || Math.hypot(it.x - focus.x, it.z - focus.z) > showR;
        if (far) {
          it.group.visible = false;
          continue; // 遠くの素材は、動かさない
        }
        it.group.visible = true;
      }
      it.grow = Math.min(1, it.grow + dt * 2);
      it.mesh.position.y = 0.4 + Math.sin(time * 2 + it.phase) * 0.08;
      it.mesh.rotation.y = time * 0.9 + it.phase;
      it.mesh.scale.setScalar(ITEM_SCALE * it.grow);
      const pulse = 1 + Math.sin(time * 3 + it.phase) * 0.08;
      it.ring.scale.set(pulse, 1, pulse);
    }
  }
}
