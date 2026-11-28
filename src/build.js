// 建築（簡単版）：材料を使って、決まった形の物を地面に置く／こわす
import * as THREE from 'three';
import { tint, mergeTinted, lowPolyMaterial } from './util.js';
import { makeLeafShapeGeometry } from './world.js';

const WOOD = 0x8a6238;
const WOOD_DARK = 0x6b4a2c;

function post(x, z, height, r = 0.1) {
  const g = new THREE.CylinderGeometry(r * 0.85, r, height, 5);
  g.translate(x, height / 2, z);
  return tint(g, WOOD_DARK, WOOD);
}

function leaf(scaleX, scaleY, scaleZ, color, colorTop) {
  const g = makeLeafShapeGeometry();
  g.scale(scaleX, scaleY, scaleZ);
  return tint(g, color, colorTop);
}

/**
 * 建てられる物の一覧。新しい物を足すときは、ここに1つ追加する。
 *   needs     … 必要な材料
 *   link      … つなぎ目までの半分の長さ [横, 奥行き]。2個目からは、置いた物のつなぎ目に、この長さぶん離して連結する
 *   colliders … 通り抜けできない場所（置いた物から見た位置 x, z と半径）
 *   marker    … true なら、遠くからでも場所が分かる目印を画面に出す
 */
export const PIECES = {
  fence: {
    name: '木の柵',
    desc: '虫の囲いや、拠点の仕切りに。',
    needs: { twig: 2 },
    link: [1.7, 0.4],
    colliders: [[-1.1, 0, 0.5], [0, 0, 0.5], [1.1, 0, 0.5]],
    make() {
      const parts = [post(-1.4, 0, 1.35), post(0, 0, 1.35), post(1.4, 0, 1.35)];
      for (const y of [0.45, 0.95]) {
        const rail = new THREE.BoxGeometry(3.1, 0.1, 0.09);
        rail.translate(0, y, 0);
        parts.push(tint(rail, WOOD));
      }
      return mergeTinted(parts);
    },
  },
  roof: {
    name: '葉っぱの屋根',
    desc: '4本の柱に葉っぱをのせた、雨よけ。',
    needs: { leaf: 3, twig: 2 },
    link: [1.7, 1.5],
    colliders: [[-1.35, -1.15, 0.24], [1.35, -1.15, 0.24], [-1.35, 1.15, 0.24], [1.35, 1.15, 0.24]],
    make() {
      const parts = [post(-1.35, -1.15, 2.45), post(1.35, -1.15, 2.45), post(-1.35, 1.15, 2.2), post(1.35, 1.15, 2.2)];
      const big = leaf(4.0, 4.5, 1.95, 0x4c9a48, 0x7fc45c);
      big.rotateX(-0.1);
      big.translate(0, 2.3, 0);
      parts.push(big);
      const top = leaf(2.9, 3.5, 1.5, 0x5fae4a, 0x9ad468);
      top.rotateY(Math.PI / 2);
      top.translate(0, 2.42, 0);
      parts.push(top);
      return mergeTinted(parts);
    },
  },
  bed: {
    name: '葉っぱの寝床',
    desc: 'やわらかい寝床。たおれたとき、ここで目をさます。',
    needs: { leaf: 3 },
    link: [1.0, 1.0],
    colliders: [],
    make() {
      const parts = [];
      const colors = [0x5fae4a, 0x74b84a, 0x4c9a48];
      for (let i = 0; i < 3; i++) {
        const g = leaf(1.7, 1.2, 1.25, colors[i]);
        g.rotateY(i * 2.1 + 0.4);
        g.translate(Math.cos(i * 2.1) * 0.35, 0.05 + i * 0.07, Math.sin(i * 2.1) * 0.35);
        parts.push(g);
      }
      return mergeTinted(parts);
    },
  },
  flag: {
    name: '目印の旗',
    desc: '立てると、遠くからでも場所が分かる。',
    needs: { twig: 1, leaf: 1 },
    link: [0.9, 0.9],
    colliders: [[0, 0, 0.18]],
    marker: true,
    make() {
      const parts = [post(0, 0, 3.4, 0.07)];
      const g = leaf(1.1, 1, 0.8, 0xc8323c, 0xe0524f);
      g.rotateZ(Math.PI / 2);
      g.translate(0, 2.85, 0.8);
      parts.push(g);
      return mergeTinted(parts);
    },
  },
};
export const PIECE_ORDER = ['fence', 'roof', 'bed', 'flag'];

const PLACE_DIST = 3.4; // 小人の何歩先に置くか
const LINK_REACH = 4.5; // 狙った場所から、これ以内にあるつなぎ目にだけ吸いつく。これより離れた所は、自由に置ける
const GUIDE_RANGE = 28; // 小人からこの範囲の、置いた物のつなぎ目を光らせる
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]]; // 置いた物から見た、4つのつなぎ目の向き（右・左・奥・手前）
const ROT_STEP = Math.PI / 8;
const solidMat = lowPolyMaterial({ side: THREE.DoubleSide });
const ghostOk = new THREE.MeshBasicMaterial({ color: 0x8dffa0, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
const ghostBad = new THREE.MeshBasicMaterial({ color: 0xff7a66, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide });

export class Builder {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.active = false;
    this.index = 0;
    this.rot = 0; // 自分で回した角度
    this.onNet = null; // 通信プレイ：置いた・こわしたをホストが知らせる
    this.placed = []; // 置いた物
    this.events = []; // 画面側に伝えたい出来事
    this.geos = {};
    this.ghost = new THREE.Mesh(new THREE.BufferGeometry(), ghostOk);
    this.ghost.visible = false;
    this.ghostId = null;
    this.ok = false;
    this.reason = '';
    this.spot = { x: 0, z: 0, yaw: 0 };
    scene.add(this.ghost);
    this.turn = 0; // 連結するとき、4方向（90度ごと）のどれを向けるか
    this.note = ''; // 案内の文（置けない理由ではなく、いまの状態の説明）
    this.link = null; // いま吸いついているつなぎ目 { item, side }
    // つなぎ目の目印（光る小さなひし形）。選ばれたつなぎ目は、大きな黄色で出す
    const dia = new THREE.OctahedronGeometry(0.22, 0);
    this.guides = new THREE.InstancedMesh(dia, new THREE.MeshBasicMaterial({ color: 0x7fe8d0, transparent: true, opacity: 0.9, depthWrite: false }), 96);
    this.guides.frustumCulled = false;
    this.guides.visible = false;
    this.guides.count = 0;
    scene.add(this.guides);
    this.pick = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 0), new THREE.MeshBasicMaterial({ color: 0xffe27a, transparent: true, opacity: 0.95, depthWrite: false }));
    this.pick.visible = false;
    scene.add(this.pick);
    this.dummy = new THREE.Object3D();
  }

  get pieceId() {
    return PIECE_ORDER[this.index];
  }

  get piece() {
    return PIECES[this.pieceId];
  }

  geometry(id) {
    if (!this.geos[id]) this.geos[id] = PIECES[id].make();
    return this.geos[id];
  }

  setActive(on) {
    this.active = on;
    if (!on) {
      this.ghost.visible = false;
      this.guides.visible = false;
      this.pick.visible = false;
    }
  }

  select(i) {
    if (i >= 0 && i < PIECE_ORDER.length) this.index = i;
  }

  rotate(dir) {
    this.rot += dir * ROT_STEP;
    this.turn = (this.turn + dir + 4) % 4; // 連結しているときは、90度ずつ
  }

  canAfford(inventory, id = this.pieceId) {
    return Object.entries(PIECES[id].needs).every(([item, n]) => inventory.count(item) >= n);
  }

  /** 置いた物から見た位置を、世界の位置に直す */
  toWorld(lx, lz, spot) {
    const c = Math.cos(spot.yaw);
    const s = Math.sin(spot.yaw);
    return { x: spot.x + lx * c + lz * s, z: spot.z - lx * s + lz * c };
  }

  /** その場所に置けるか（ほかの物・水たまり・小人・虫と重ならないか） */
  spotFree(ctx, spot) {
    const points = [[0, 0, 0.4], ...this.piece.colliders];
    for (const [lx, lz, r] of points) {
      const p = this.toWorld(lx, lz, spot);
      if (!this.world.isFree(p.x, p.z, r + 0.1) || this.world.inPuddle(p.x, p.z, 0.5)) return false;
      if (Math.hypot(p.x - ctx.player.pos.x, p.z - ctx.player.pos.z) < r + 0.5) return false;
      for (const b of ctx.bugs.list) {
        if (!b.dead && Math.hypot(p.x - b.pos.x, p.z - b.pos.z) < r + b.def.radius) return false;
      }
    }
    return true;
  }

  /** 置いた物 it の、side 番目（0右 1左 2奥 3手前）のつなぎ目の、世界での位置と向き */
  socketOf(it, side) {
    const [lx, lz] = SIDES[side];
    const d = this.toWorld(lx, lz, { x: 0, z: 0, yaw: it.yaw });
    const h = side < 2 ? it.def.link[0] : it.def.link[1];
    return { x: it.x + d.x * h, z: it.z + d.z * h, dx: d.x, dz: d.z, h };
  }

  /** そのつなぎ目に、いま選んでいる部品を連結したときの、置き場所（向きは turn で決まる） */
  linkSpot(it, side) {
    const sk = this.socketOf(it, side);
    const yaw = it.yaw + this.turn * (Math.PI / 2);
    // 連結する側から見て、相手（置いた物）の向きは -(dx,dz)。その向きの、自分の半分の長さを使う
    const c = Math.cos(yaw);
    const sn = Math.sin(yaw);
    const wx = -sk.dx;
    const wz = -sk.dz;
    const lx = wx * c - wz * sn;
    const lz = wx * sn + wz * c;
    const my = this.piece.link;
    const h2 = Math.abs(lx) > Math.abs(lz) ? my[0] : my[1];
    return { x: it.x + sk.dx * (sk.h + h2), z: it.z + sk.dz * (sk.h + h2), yaw };
  }

  /** そのつなぎ目は、もう別の物でふさがっているか */
  socketTaken(it, side) {
    const sk = this.socketOf(it, side);
    for (const o of this.placed) {
      if (o === it) continue;
      // 相手の中心は、つなぎ目から「相手の半分の長さ」だけ外側にある（屋根のように大きい物も、ふさぐ）
      const ox = o.x - sk.x;
      const oz = o.z - sk.z;
      const along = ox * sk.dx + oz * sk.dz;
      const side2 = Math.abs(ox * sk.dz - oz * sk.dx);
      if (along > -0.4 && along < Math.max(...o.def.link) + 0.4 && side2 < 1.3) return true;
    }
    return false;
  }

  /** 毎フレーム：置く場所の見本（半透明）を出す。1個目は自由、2個目からは、置いた物のつなぎ目に吸いつく */
  update(ctx, camYaw) {
    if (!this.active) return;
    const pl = ctx.player;
    const spot = this.spot;
    const aimX = pl.pos.x - Math.sin(camYaw) * PLACE_DIST;
    const aimZ = pl.pos.z - Math.cos(camYaw) * PLACE_DIST;
    if (this.ghostId !== this.pieceId) {
      this.ghostId = this.pieceId;
      this.ghost.geometry = this.geometry(this.pieceId);
    }
    const afford = this.canAfford(ctx.inventory);
    this.link = null;
    let free;
    let reasonFree;
    if (this.placed.length === 0) {
      // 1個目：好きな場所に、好きな向きで置ける
      spot.x = aimX;
      spot.z = aimZ;
      spot.yaw = camYaw + this.rot;
      this.note = '1個目は、好きな場所に置ける。置いた物のつなぎ目に近づくと、吸いついて連結する';
      free = this.spotFree(ctx, spot);
      reasonFree = 'ここには置けない';
      this.guides.visible = false;
      this.pick.visible = false;
    } else {
      // 2個目から：置いた物の、あいているつなぎ目のうち、狙った場所にいちばん近いものに吸いつく
      let best = null;
      const marks = [];
      for (const it of this.placed) {
        if (Math.hypot(it.x - pl.pos.x, it.z - pl.pos.z) > GUIDE_RANGE + 10) continue;
        for (let side = 0; side < 4; side++) {
          if (this.socketTaken(it, side)) continue;
          const sk = this.socketOf(it, side);
          if (Math.hypot(sk.x - pl.pos.x, sk.z - pl.pos.z) < GUIDE_RANGE) marks.push(sk, it);
          const cand = this.linkSpot(it, side);
          const d = Math.hypot(cand.x - aimX, cand.z - aimZ);
          if (d > LINK_REACH) continue;
          const ok = this.spotFree(ctx, cand);
          const score = d + (ok ? 0 : 100); // 置ける場所を優先する
          if (!best || score < best.score) best = { score, it, side, cand, ok, sk };
        }
      }
      this.showGuides(marks, best);
      if (best) {
        spot.x = best.cand.x;
        spot.z = best.cand.z;
        spot.yaw = best.cand.yaw;
        this.link = { item: best.it, side: best.side };
        free = best.ok;
        reasonFree = 'ここは、ほかの物や虫とぶつかる（Zで向きを変えるか、別のつなぎ目へ）';
        this.note = 'つなぎ目に吸いつく。Z・Xで向きを変える';
      } else {
        // つなぎ目から離れた所は、1個目と同じように、好きな場所・好きな向きで置ける
        spot.x = aimX;
        spot.z = aimZ;
        spot.yaw = camYaw + this.rot;
        free = this.spotFree(ctx, spot);
        reasonFree = 'ここには置けない';
        this.note = '光るつなぎ目に近づくと、吸いついて連結する。離れた所は、好きな場所に置ける';
      }
    }
    this.ok = !!free && afford;
    this.reason = !afford ? '材料が足りない' : !free ? reasonFree : '';
    this.ghost.material = this.ok ? ghostOk : ghostBad;
    this.ghost.position.set(spot.x, this.world.heightAt(spot.x, spot.z), spot.z);
    this.ghost.rotation.set(0, spot.yaw, 0);
    this.ghost.visible = true;
  }

  /** つなぎ目の光る印を、並べなおす（選ばれたつなぎ目は、大きな黄色） */
  showGuides(marks, best) {
    const n = Math.min(marks.length / 2, 96);
    const t = performance.now() * 0.003;
    for (let i = 0; i < n; i++) {
      const sk = marks[i * 2];
      this.dummy.position.set(sk.x, this.world.heightAt(sk.x, sk.z) + 0.9 + Math.sin(t + i) * 0.08, sk.z);
      this.dummy.rotation.set(0, t + i, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.guides.setMatrixAt(i, this.dummy.matrix);
    }
    this.guides.count = n;
    this.guides.instanceMatrix.needsUpdate = true;
    this.guides.visible = n > 0;
    if (best) {
      this.pick.position.set(best.sk.x, this.world.heightAt(best.sk.x, best.sk.z) + 1.0 + Math.sin(t * 2) * 0.1, best.sk.z);
      this.pick.rotation.y = t * 1.5;
      this.pick.visible = true;
    } else this.pick.visible = false;
  }

  /** 見本の場所に、実際に置く */
  place(ctx) {
    if (!this.active) return null;
    if (!this.ok) {
      this.events.push({ type: 'blocked', reason: this.reason });
      return null;
    }
    const id = this.pieceId;
    for (const [item, n] of Object.entries(PIECES[id].needs)) ctx.inventory.remove(item, n);
    const item = this.add(id, this.spot.x, this.spot.z, this.spot.yaw);
    this.events.push({ type: 'placed', item });
    return item;
  }

  /** 材料を使わずに、指定の場所へ置く（保存した記録を元にもどすときにも使う） */
  add(id, x, z, yaw) {
    const def = PIECES[id];
    const spot = { x, z, yaw };
    const mesh = new THREE.Mesh(this.geometry(id), solidMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const y = this.world.heightAt(x, z);
    mesh.position.set(x, y, z);
    mesh.rotation.set(0, yaw, 0);
    this.scene.add(mesh);
    const colliders = def.colliders.map(([lx, lz, r]) => ({ ...this.toWorld(lx, lz, spot), r }));
    this.world.colliders.push(...colliders);
    const item = { id, def, mesh, colliders, x, y, z, yaw };
    this.placed.push(item);
    if (this.onNet) this.onNet({ k: 'add', id, x, z, yaw });
    return item;
  }

  nearest(pos, range) {
    let best = null;
    let bestD = range;
    for (const it of this.placed) {
      const d = Math.hypot(it.x - pos.x, it.z - pos.z);
      if (d < bestD) {
        bestD = d;
        best = it;
      }
    }
    return best;
  }

  /** こわす。材料は全部もどってくる。 */
  remove(item, ctx) {
    this.scene.remove(item.mesh);
    for (const c of item.colliders) {
      const i = this.world.colliders.indexOf(c);
      if (i >= 0) this.world.colliders.splice(i, 1);
    }
    for (const [id, n] of Object.entries(item.def.needs)) ctx.inventory.add(id, n);
    const index = this.placed.indexOf(item);
    this.placed.splice(index, 1);
    if (this.onNet) this.onNet({ k: 'del', i: index });
    this.events.push({ type: 'removed', item });
  }
}
