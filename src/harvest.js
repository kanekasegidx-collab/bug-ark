// 殴って素材を集められるもの（大きな木・大きなキノコ）
//   木      … 何度でも殴れる。殴るたびに枝が取れ、ときどき葉っぱも落ちてくる
//   キノコ  … 殴るとキノコが取れる。殴り続けると倒れて消え、しばらくすると生えてくる
import * as THREE from 'three';
import { tint, clamp } from './util.js';

const MUSHROOM_HP = 6; // 倒れるまでに必要な強さの合計（素手は1、棒は2）
const REGROW_SECONDS = 150; // 倒れたキノコが、また生えてくるまでの時間
const HITS_PER_ITEM = 2; // この強さぶん殴るごとに、素材が1つ取れる
const TREE_STOCK = 6; // 木から取れる枝の「たくわえ」。殴ると1本ずつへり、空になると取れない
const TREE_REGROW_SECONDS = 22; // 枝が1本ふえるまでの時間（つまり、1分で3本ほど）

const chipGeo = tint(new THREE.BoxGeometry(0.12, 0.12, 0.12), 0xffffff);
const chipMats = {
  tree: new THREE.MeshLambertMaterial({ color: 0x8a6a48 }),
  mushroom: new THREE.MeshLambertMaterial({ color: 0xeadfc6 }),
};

export class Harvest {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.chips = [];
    this.events = []; // 画面側に伝えたい出来事（'gain' / 'felled' / 'thud'）
    this.nodes = [];
    this.nodes.push({ type: 'tree', name: '木', x: world.tree.x, z: world.tree.z, r: world.tree.r + 0.3, bank: 0, gains: 0, stock: TREE_STOCK });
    for (const m of world.mushrooms) {
      this.nodes.push({
        type: 'mushroom',
        name: 'キノコ',
        x: m.x,
        z: m.z,
        r: m.collider.r,
        mesh: m.mesh,
        collider: m.collider,
        baseQ: m.mesh.quaternion.clone(),
        hp: MUSHROOM_HP,
        bank: 0,
        state: 'up', // up（立っている）/ falling（倒れている途中）/ gone（消えた）/ growing（生えてくる途中）
        t: 0,
        wobble: 0,
        axis: new THREE.Vector3(1, 0, 0),
      });
    }
  }

  /** 位置 (px,pz) から (fx,fz) の向きに、reach の距離まで届く「殴れるもの」を探す */
  find(px, pz, fx, fz, reach) {
    let best = null;
    let bestD = Infinity;
    for (const n of this.nodes) {
      if (n.type === 'mushroom' && n.state !== 'up') continue;
      const dx = n.x - px;
      const dz = n.z - pz;
      const d = Math.hypot(dx, dz);
      const gap = d - n.r; // 表面までの距離
      if (gap > reach) continue;
      if (d > 1e-3 && (dx * fx + dz * fz) / d < 0.2) continue; // 正面にないものは対象外
      if (gap < bestD) {
        bestD = gap;
        best = n;
      }
    }
    return best;
  }

  /** 半径 radius の円が触れている「殴れるもの」を返す（転がってぶつかる判定に使う） */
  touching(x, z, radius, margin = 0.35) {
    for (const n of this.nodes) {
      if (n.type === 'mushroom' && n.state !== 'up') continue;
      if (Math.hypot(n.x - x, n.z - z) < n.r + radius + margin) return n;
    }
    return null;
  }

  /** 殴る。当たったものを返す（何もなければ null）。 */
  strike(px, pz, fx, fz, reach, power, ctx) {
    const node = this.find(px, pz, fx, fz, reach);
    if (node) this.hit(node, power, px, pz, ctx);
    return node;
  }

  hit(node, power, fromX, fromZ, ctx) {
    const dx = node.x - fromX;
    const dz = node.z - fromZ;
    const d = Math.hypot(dx, dz) || 1;
    const ux = dx / d;
    const uz = dz / d;
    // 殴った場所から、かけらが飛ぶ
    const cx = node.x - ux * node.r;
    const cz = node.z - uz * node.r;
    this.addChips(node.type, cx, this.world.heightAt(cx, cz) + 1.0, cz, -ux, -uz);
    this.events.push({ type: 'thud', node });

    node.bank += power;
    const itemId = node.type === 'tree' ? 'twig' : 'mushroom';
    while (node.bank >= HITS_PER_ITEM) {
      node.bank -= HITS_PER_ITEM;
      if (node.type === 'tree') {
        // 木の枝には、取れる数に限りがある（時間がたつと、少しずつ新しい枝が落ちてくる）
        if (node.stock < 1) {
          node.bank = 0;
          this.events.push({ type: 'depleted', node });
          break;
        }
        node.stock -= 1;
      }
      this.give(itemId, ctx);
      if (node.type === 'tree') {
        node.gains++;
        if (node.gains % 3 === 0) this.give('leaf', ctx); // ときどき、葉っぱも落ちてくる
      }
    }
    if (node.type !== 'mushroom') return;
    node.hp -= power;
    node.wobble = 1;
    node.axis.set(uz, 0, -ux); // 殴られた向きに倒れるための、回転の軸
    if (node.hp <= 0) {
      node.state = 'falling';
      node.t = 0;
      const i = this.world.colliders.indexOf(node.collider);
      if (i >= 0) this.world.colliders.splice(i, 1); // 倒れたら、通り抜けられるようにする
      this.give(itemId, ctx); // 倒したおまけ
      this.events.push({ type: 'felled', node });
    }
  }

  give(id, ctx) {
    ctx.inventory.add(id, 1);
    this.events.push({ type: 'gain', id });
  }

  addChips(kind, x, y, z, nx, nz) {
    for (let i = 0; i < 4; i++) {
      const mesh = new THREE.Mesh(chipGeo, chipMats[kind]);
      mesh.position.set(x, y + (i - 1.5) * 0.15, z);
      const side = (i - 1.5) * 1.3;
      const vel = new THREE.Vector3(nx * 2.4 - nz * side, 3 + (i % 2) * 1.2, nz * 2.4 + nx * side);
      this.scene.add(mesh);
      this.chips.push({ mesh, vel, life: 0.7 });
    }
  }

  update(dt) {
    for (let i = this.chips.length - 1; i >= 0; i--) {
      const c = this.chips[i];
      c.vel.y -= 14 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.rotation.x += dt * 12;
      c.mesh.rotation.y += dt * 9;
      c.life -= dt;
      if (c.life <= 0) {
        this.scene.remove(c.mesh);
        this.chips.splice(i, 1);
      }
    }

    const q = new THREE.Quaternion();
    for (const n of this.nodes) {
      if (n.type === 'tree') n.stock = Math.min(TREE_STOCK, n.stock + dt / TREE_REGROW_SECONDS);
      if (n.type !== 'mushroom') continue;
      n.t += dt;
      if (n.state === 'up') {
        if (n.wobble > 0) {
          // 殴られると、ぐらぐらゆれる
          n.wobble = Math.max(0, n.wobble - dt * 2.4);
          q.setFromAxisAngle(n.axis, Math.sin(n.t * 34) * 0.07 * n.wobble + 0.05 * n.wobble);
          n.mesh.quaternion.copy(n.baseQ).premultiply(q);
        }
      } else if (n.state === 'falling') {
        // 倒れる → 小さくなって消える
        const fall = clamp(n.t / 0.75, 0, 1);
        q.setFromAxisAngle(n.axis, fall * fall * 1.5);
        n.mesh.quaternion.copy(n.baseQ).premultiply(q);
        const fade = clamp((n.t - 1.3) / 0.6, 0, 1);
        n.mesh.scale.setScalar(1 - fade);
        if (fade >= 1) {
          n.state = 'gone';
          n.mesh.visible = false;
          n.t = 0;
        }
      } else if (n.state === 'gone') {
        if (n.t >= REGROW_SECONDS) {
          n.state = 'growing';
          n.t = 0;
          n.mesh.visible = true;
          n.mesh.quaternion.copy(n.baseQ);
          n.mesh.scale.setScalar(0.01);
        }
      } else if (n.state === 'growing') {
        const grow = clamp(n.t / 2.5, 0, 1);
        n.mesh.scale.setScalar(Math.max(0.01, grow));
        if (grow >= 1) {
          n.state = 'up';
          n.hp = MUSHROOM_HP;
          n.bank = 0;
          n.wobble = 0;
          this.world.colliders.push(n.collider);
        }
      }
    }
  }
}
