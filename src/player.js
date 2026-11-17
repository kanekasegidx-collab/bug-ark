// 主人公の小人：見た目・移動・ジャンプ・虫に乗る
import * as THREE from 'three';
import { damp, angleDamp, lerp, tint, lowPolyMaterial } from './util.js';
import { itemGeometry } from './items.js';

const WALK_SPEED = 5.4;
const RUN_SPEED = 9.2;
const JUMP_SPEED = 6.6;
const GRAVITY = 18;
const RADIUS = 0.3;

function part(geo, colorBottom, colorTop, mat) {
  const m = new THREE.Mesh(tint(geo, colorBottom, colorTop), mat);
  m.castShadow = true;
  return m;
}

function buildModel() {
  const g = new THREE.Group();
  const mat = lowPolyMaterial();
  const parts = {};

  const torso = part(new THREE.CylinderGeometry(0.17, 0.25, 0.46, 7), 0x3b7a48, 0x62ab5c, mat);
  torso.position.y = 0.66;
  g.add(torso);

  const pack = part(new THREE.BoxGeometry(0.24, 0.26, 0.14), 0x8a5f38, 0xa87748, mat);
  pack.position.set(0, 0.7, -0.22);
  g.add(pack);

  const head = part(new THREE.IcosahedronGeometry(0.19, 1), 0xefc79d, undefined, mat);
  head.position.y = 1.05;
  g.add(head);

  // どんぐりの帽子
  const hat = part(new THREE.SphereGeometry(0.235, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), 0x6d4a2b, 0x8a6238, mat);
  hat.scale.y = 0.8;
  hat.position.y = 1.08;
  g.add(hat);
  const stalk = part(new THREE.CylinderGeometry(0.02, 0.03, 0.1, 5), 0x5a3d24, undefined, mat);
  stalk.position.y = 1.31;
  g.add(stalk);

  for (const s of [1, -1]) {
    const eye = part(new THREE.BoxGeometry(0.035, 0.05, 0.02), 0x2a2420, undefined, mat);
    eye.position.set(s * 0.07, 1.04, 0.18);
    g.add(eye);
  }

  const limb = (w, h, d, colorBottom, colorTop) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate(0, -h / 2, 0); // 付け根を回転の中心にする
    return part(geo, colorBottom, colorTop, mat);
  };
  parts.legL = limb(0.12, 0.44, 0.13, 0x4a382a, 0x6b523c);
  parts.legR = limb(0.12, 0.44, 0.13, 0x4a382a, 0x6b523c);
  parts.legL.position.set(0.09, 0.44, 0);
  parts.legR.position.set(-0.09, 0.44, 0);
  parts.armL = limb(0.09, 0.36, 0.09, 0xefc79d, 0x4c9152);
  parts.armR = limb(0.09, 0.36, 0.09, 0xefc79d, 0x4c9152);
  parts.armL.position.set(0.25, 0.85, 0);
  parts.armR.position.set(-0.25, 0.85, 0);
  g.add(parts.legL, parts.legR, parts.armL, parts.armR);

  // 手に持つ道具（選んでいるものだけ表示する）
  parts.held = {};
  for (const id of ['pebble', 'stick', 'sporeBag']) {
    const m = new THREE.Mesh(itemGeometry(id), mat);
    m.castShadow = true;
    if (id === 'stick') {
      m.rotation.x = Math.PI / 2;
      m.position.set(0, -0.36, 0.32);
    } else {
      m.scale.setScalar(0.7);
      m.position.set(0, -0.5, 0.04);
    }
    m.visible = false;
    parts.armR.add(m);
    parts.held[id] = m;
  }

  return { group: g, parts };
}

export class Player {
  constructor(scene, world) {
    const { group, parts } = buildModel();
    this.group = group;
    this.parts = parts;
    this.world = world;
    this.pos = new THREE.Vector3(0, world.heightAt(0, 0), 0);
    this.yaw = Math.PI;
    this.velY = 0;
    this.onGround = true;
    this.hSpeed = 0; // 水平方向の速さ（虫をおどろかせる判定にも使う）
    this.dirX = 0;
    this.dirZ = 1;
    this.walkPhase = 0;
    this.landed = false; // このフレームで着地したか
    this.mount = null; // 乗っている虫
    this.knockX = 0; // はじき飛ばされたときの勢い
    this.knockZ = 0;
    this.swingT = 0; // 道具をふる動きの残り時間
    this.tiltQ = null; // 木につかまった虫に乗っているときの、体の傾き
    this.mantle = null; // 石や缶によじ登っている途中の動き
    this.pushT = 0; // 乗れる物に向かって押しつづけている時間
    this.maxHp = 100; // 体力の上限
    this.hp = 100;
    this.dead = false; // 体力がなくなって、たおれたか
    this.sinceHurt = 99; // 最後にダメージを受けてからの時間
    this.events = []; // 画面側に伝えたい出来事（'hurt' / 'down'）
    scene.add(group);
  }

  /** 手に持つ道具の表示を切りかえる（null で何も持たない） */
  setHeld(id) {
    for (const [key, m] of Object.entries(this.parts.held)) m.visible = key === id;
  }

  /** 道具をふる・投げる動き。同時に、その方向を向く */
  swing(dirX, dirZ) {
    this.swingT = 0.32;
    this.yaw = Math.atan2(dirX, dirZ);
  }

  /** はじき飛ばされる（けがはしない） */
  knock(dirX, dirZ, power) {
    if (this.mount) return;
    this.knockX = dirX * power;
    this.knockZ = dirZ * power;
    this.velY = 6;
    this.onGround = false;
  }

  /** 敵にかみつかれる。虫に乗っているときは、虫が守ってくれてダメージが半分になる */
  hurt(amount, dirX, dirZ) {
    if (this.dead || this.sinceHurt < 0.35) return;
    if (this.mount && this.mount.shelled) {
      this.events.push('guarded'); // 殻にこもったカタツムリが、攻撃をはね返す
      this.sinceHurt = 0.2;
      return;
    }
    this.hp = Math.max(0, this.hp - (this.mount ? amount * 0.5 : amount));
    this.sinceHurt = 0;
    this.knock(dirX, dirZ, 6);
    this.events.push('hurt');
    if (this.hp <= 0) {
      this.dead = true;
      this.events.push('down');
    }
  }

  heal(amount) {
    this.hp = Math.min(this.maxHp, this.hp + amount);
  }

  /** たおれたあと、指定の場所で元気になって目をさます */
  reviveAt(x, z) {
    if (this.mount) this.dismount();
    this.pos.set(x, this.world.heightAt(x, z), z);
    this.world.resolve(this.pos, RADIUS);
    this.pos.y = this.world.heightAt(this.pos.x, this.pos.z);
    this.mantle = null;
    this.hp = this.maxHp;
    this.dead = false;
    this.velY = 0;
    this.onGround = true;
    this.knockX = this.knockZ = 0;
    this.hSpeed = 0;
    this.sinceHurt = 0;
  }

  get isMounted() {
    return this.mount !== null;
  }

  rideOn(bug) {
    this.mount = bug;
    bug.setMounted(true);
    this.velY = 0;
    this.onGround = true;
  }

  dismount() {
    const bug = this.mount;
    if (!bug) return;
    bug.setMounted(false);
    this.mount = null;
    this.tiltQ = null;
    // 虫の右側に降りる
    const off = bug.def.radius + 0.5;
    this.pos.set(bug.pos.x + Math.cos(bug.yaw) * off, bug.pos.y, bug.pos.z - Math.sin(bug.yaw) * off);
    this.world.resolve(this.pos, RADIUS);
    // 虫が石や缶の上にいたなら、その上に降りる
    this.pos.y = this.world.floorAt(this.pos.x, this.pos.z, bug.pos.y);
    this.hSpeed = 0;
  }

  update(dt, input, camYaw, bugs) {
    const world = this.world;
    let ix = (input.down('KeyD') ? 1 : 0) - (input.down('KeyA') ? 1 : 0);
    let iz = (input.down('KeyW') ? 1 : 0) - (input.down('KeyS') ? 1 : 0);
    const len = Math.hypot(ix, iz);
    if (len > 0) {
      ix /= len;
      iz /= len;
    }
    // カメラの向きを基準に、進む方向を決める
    const dx = -Math.sin(camYaw) * iz + Math.cos(camYaw) * ix;
    const dz = -Math.cos(camYaw) * iz - Math.sin(camYaw) * ix;
    this.landed = false;
    // しばらくダメージを受けていなければ、体力が少しずつ回復する
    this.sinceHurt += dt;
    if (this.sinceHurt > 8 && this.hp < this.maxHp) this.heal(2.5 * dt);

    if (this.mount) {
      const bug = this.mount;
      this.mantle = null;
      bug.drive(dt, dx, dz, len > 0, input); // drive の最後で虫の高さまで更新するので、座る位置が1コマおくれない
      // 座る位置。転がっているときは、玉の上に立って走る
      const fwd = bug.def.seatForward || 0;
      const standH = bug.def.ability && bug.def.ability.standHeight;
      const seatY = standH ? lerp(bug.def.seatHeight - 0.4, standH, bug.curl) : bug.def.seatHeight - 0.4;
      if (bug.cling) {
        // 幹につかまっている虫の背中に、同じ傾きで座る
        this.pos.copy(bug.pos).addScaledVector(bug.clingN, seatY).addScaledVector(bug.clingDir, fwd);
        this.tiltQ = bug.clingQ;
      } else {
        this.pos.set(bug.pos.x + Math.sin(bug.yaw) * fwd, bug.pos.y + seatY, bug.pos.z + Math.cos(bug.yaw) * fwd);
        this.tiltQ = null;
      }
      this.yaw = bug.yaw;
      this.hSpeed = bug.speedNow;
      this.animate(dt, bug.rolling ? 'ground' : 'ride');
      return;
    }

    // 石や缶によじ登っている途中：決まった動きで、頂上まで体を持ち上げる
    if (this.mantle) {
      const m = this.mantle;
      m.t += dt;
      const k = Math.min(1, m.t / m.dur);
      const e = k * k * (3 - 2 * k);
      this.pos.x = m.x0 + (m.x1 - m.x0) * e;
      this.pos.z = m.z0 + (m.z1 - m.z0) * e;
      // 先に上へ上がってから、前に乗り出す
      this.pos.y = m.y0 + (m.y1 - m.y0) * Math.min(1, e * 1.5);
      this.velY = 0;
      this.hSpeed = 0;
      if (k >= 1) {
        this.mantle = null;
        this.onGround = true;
        this.landed = true;
      }
      this.animate(dt, 'air');
      return;
    }

    let target = len > 0 ? (input.down('ShiftLeft') || input.down('ShiftRight') ? RUN_SPEED : WALK_SPEED) : 0;
    const wading = world.inWater(this.pos.x, this.pos.z);
    if (wading) target *= 0.6;
    this.hSpeed = damp(this.hSpeed, target, 12, dt);
    if (len > 0) {
      this.dirX = dx;
      this.dirZ = dz;
      this.yaw = angleDamp(this.yaw, Math.atan2(dx, dz), 14, dt);
    }
    this.pos.x += (this.dirX * this.hSpeed + this.knockX) * dt;
    this.pos.z += (this.dirZ * this.hSpeed + this.knockZ) * dt;
    this.knockX = damp(this.knockX, 0, 3.5, dt);
    this.knockZ = damp(this.knockZ, 0, 3.5, dt);
    world.resolve(this.pos, RADIUS);
    // 乗れる物に向かって押しつづけると、よじ登る（高いものほど、時間がかかる）
    const spot = len > 0 && this.onGround ? world.climbSpot(this.pos, RADIUS, dx, dz, this.pos.y) : null;
    if (spot) {
      this.pushT += dt;
      if (this.pushT > 0.22) {
        this.pushT = 0;
        this.mantle = { t: 0, dur: 0.35 + spot.height * 0.09, x0: this.pos.x, y0: this.pos.y, z0: this.pos.z, x1: spot.x, y1: spot.y, z1: spot.z };
        this.events.push('climb');
      }
    } else {
      this.pushT = 0;
      // 高すぎる物を押しつづけたら、一度だけ知らせる
      if (len > 0 && this.onGround && world.tooHighAhead(this.pos, RADIUS, dx, dz, this.pos.y)) {
        this.highT = (this.highT || 0) + dt;
        if (this.highT > 0.5) { this.highT = -3; this.events.push('tooHigh'); }
      } else this.highT = (this.highT || 0) < 0 ? Math.min(0, this.highT + dt) : 0;
    }
    for (const b of bugs) {
      if (b.dead) continue;
      const ox = this.pos.x - b.pos.x;
      const oz = this.pos.z - b.pos.z;
      const min = b.def.radius + RADIUS;
      const d = Math.hypot(ox, oz);
      if (d < min && d > 1e-4) {
        this.pos.x = b.pos.x + (ox / d) * min;
        this.pos.z = b.pos.z + (oz / d) * min;
      }
    }

    const ground = world.floorAt(this.pos.x, this.pos.z, this.pos.y);
    if (this.onGround && ground < this.pos.y - 0.9) this.onGround = false; // 石や缶のふちから外へ出たら、落ちる
    if (this.onGround && input.wasPressed('Space')) {
      this.velY = JUMP_SPEED;
      this.onGround = false;
    }
    if (this.onGround) {
      this.pos.y = ground; // 坂でも足が地面から離れないようにする
      this.velY = 0;
    } else {
      this.velY -= GRAVITY * dt;
      this.pos.y += this.velY * dt;
      if (this.pos.y <= ground) {
        this.pos.y = ground;
        this.velY = 0;
        this.onGround = true;
        this.landed = true;
      }
    }
    this.animate(dt, this.onGround ? 'ground' : 'air');
  }

  animate(dt, mode) {
    const p = this.parts;
    let legL = 0, legR = 0, armL = 0, armR = 0, spread = 0, bob = 0;
    if (mode === 'ride') {
      legL = legR = -1.25;
      spread = 0.55;
      armL = armR = -0.55;
    } else if (mode === 'air') {
      legL = 0.5;
      legR = -0.3;
      armL = armR = -2.4;
    } else {
      const amt = Math.min(1, this.hSpeed / WALK_SPEED);
      this.walkPhase += dt * (5 + this.hSpeed * 1.5) * (amt > 0.05 ? 1 : 0);
      const s = Math.sin(this.walkPhase) * amt;
      legL = s * 0.8;
      legR = -s * 0.8;
      armL = -s * 0.65;
      armR = s * 0.65;
      bob = Math.abs(Math.cos(this.walkPhase)) * 0.035 * amt;
    }
    const r = 1 - Math.exp(-18 * dt);
    p.legL.rotation.x += (legL - p.legL.rotation.x) * r;
    p.legR.rotation.x += (legR - p.legR.rotation.x) * r;
    p.armL.rotation.x += (armL - p.armL.rotation.x) * r;
    p.armR.rotation.x += (armR - p.armR.rotation.x) * r;
    if (this.swingT > 0) {
      // 道具をふる：腕を後ろに引いてから、前へふり下ろす
      this.swingT -= dt;
      p.armR.rotation.x = lerp(-2.9, 0.5, 1 - Math.max(0, this.swingT) / 0.32);
    }
    p.legL.rotation.z += (spread - p.legL.rotation.z) * r;
    p.legR.rotation.z += (-spread - p.legR.rotation.z) * r;
    this.group.position.set(this.pos.x, this.pos.y + bob, this.pos.z);
    if (this.tiltQ) this.group.quaternion.copy(this.tiltQ);
    else this.group.rotation.set(0, this.yaw, 0);
  }
}
