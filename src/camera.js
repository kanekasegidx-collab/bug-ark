// 三人称カメラ：小人の背後から、マウスで自由に回せる
import * as THREE from 'three';
import { clamp, damp, angleDamp } from './util.js';

// 上下の角度の下限。-0.3より下は「地面すれすれから上を見上げる」視点になり、-1.5でほぼ真上を見る
const MIN_PITCH = -1.6;
const _dir = new THREE.Vector3();
const LOW_PITCH = -0.3; // これより下は、カメラの位置は変えず、向きだけ上へ向ける

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.yaw = 0.55; // 横の向き
    this.pitch = 0.3; // 上下の角度（大きいほど上から見下ろす）
    this.dist = 7.5;
    this.distTarget = 7.5;
    this.focus = new THREE.Vector3();
    this.ready = false;
    this.viewDist = this.dist;
    this.distScale = 1;
    this.autoYaw = null; // ゆっくり合わせにいく向き（なければ null）
  }

  /** カメラの向きを、指定の向きへなめらかに合わせる */
  easeYawTo(yaw) {
    this.autoYaw = yaw;
  }

  update(dt, input, target, lift, world, distScale = 1) {
    // 1フレームで回せる量には上限をつける（万一おかしな入力が来ても、視点が急に反対を向かないようにする）
    const sens = input.sensitivity || 1;
    this.yaw -= clamp(input.lookDX, -240, 240) * 0.0026 * sens;
    this.pitch += clamp(input.lookDY, -240, 240) * 0.0022 * sens;
    // 矢印キーでも視点を回せる（マウスが使いにくい環境向け）
    if (input.down('ArrowLeft')) this.yaw += 1.9 * dt;
    if (input.down('ArrowRight')) this.yaw -= 1.9 * dt;
    if (input.down('ArrowUp')) this.pitch -= 1.2 * dt;
    if (input.down('ArrowDown')) this.pitch += 1.2 * dt;
    // 自動で向きを合わせている途中（木につかまったときなど）。マウスを動かしたら、そこでやめる
    if (this.autoYaw !== null) {
      if (Math.abs(input.lookDX) > 2) this.autoYaw = null;
      else {
        this.yaw = angleDamp(this.yaw, this.autoYaw, 5, dt);
        if (Math.abs(Math.atan2(Math.sin(this.yaw - this.autoYaw), Math.cos(this.yaw - this.autoYaw))) < 0.03) this.autoYaw = null;
      }
    }
    this.pitch = clamp(this.pitch, MIN_PITCH, 1.35);
    const zoom = input.zoom + (input.wasPressed('BracketRight') ? 1 : 0) - (input.wasPressed('BracketLeft') ? 1 : 0);
    if (zoom) this.distTarget = clamp(this.distTarget * (1 + zoom * 0.12), 3, 16);
    this.distScale = damp(this.distScale, distScale, 4, dt); // 大きな虫に乗ったときは、少し引いて映す
    this.dist = damp(this.dist, this.distTarget * this.distScale, 10, dt);

    const fx = target.x;
    const fy = target.y + lift;
    const fz = target.z;
    if (!this.ready) {
      this.focus.set(fx, fy, fz);
      this.ready = true;
    } else {
      this.focus.x = damp(this.focus.x, fx, 16, dt);
      this.focus.y = damp(this.focus.y, fy, 9, dt);
      this.focus.z = damp(this.focus.z, fz, 16, dt);
    }

    const posPitch = Math.max(this.pitch, LOW_PITCH);
    const cp = Math.cos(posPitch);
    const cam = this.camera;
    cam.position.set(
      this.focus.x + Math.sin(this.yaw) * cp * this.dist,
      this.focus.y + Math.sin(posPitch) * this.dist,
      this.focus.z + Math.cos(this.yaw) * cp * this.dist
    );
    // 地面にもぐらないようにする（低くすると、草や木を見上げる視点になる）
    const minY = world.heightAt(cam.position.x, cam.position.z) + 0.35;
    if (cam.position.y < minY) cam.position.y = minY;
    cam.lookAt(this.focus);
    // 下限をこえて上を向いたぶんは、カメラをそのまま上へ向ける（ほぼ真上の空まで見える）
    if (this.pitch < LOW_PITCH) {
      // いま向いている上向きの角度に、足りないぶんを足す。ただし真上（90度）を少し手前でとめて、ひっくり返らないようにする
      const e0 = Math.asin(clamp(cam.getWorldDirection(_dir).y, -1, 1));
      cam.rotateX(Math.max(0, Math.min(LOW_PITCH - this.pitch, 1.5 - e0)));
    }
    this.viewDist = cam.position.distanceTo(this.focus); // 草を透かす範囲の計算に使う
  }
}
