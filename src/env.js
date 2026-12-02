// 昼と夜、天気（時間で明るさと空の色が変わり、ときどき雨が降る）
import * as THREE from 'three';
import { clamp, lerp, smoothstep, mulberry32 } from './util.js';

const HOUR_SECONDS_DAY = 26; // 昼の1時間ぶんの実時間（秒）。5〜19時の14時間で、約6分
const HOUR_SECONDS_NIGHT = 13; // 夜は早く進む。19〜5時の10時間で、約2分
const DAWN = 5;
const DUSK = 19;

// 色（昼・夕方や明け方・夜）
const C = {
  fogDay: new THREE.Color(0xdcefd9),
  fogDusk: new THREE.Color(0xf0c9a2),
  fogNight: new THREE.Color(0x2c3e5a),
  fogRain: new THREE.Color(0x9aa9ae),
  skyDay: new THREE.Color(1, 1, 1),
  skyDusk: new THREE.Color(1.0, 0.78, 0.62),
  skyNight: new THREE.Color(0.2, 0.26, 0.42),
  sunDay: new THREE.Color(0xfff0cf),
  sunDusk: new THREE.Color(0xffb070),
  sunNight: new THREE.Color(0x8fa8ff), // 月明かり
  hemiDay: new THREE.Color(0xe4f4ff),
  hemiNight: new THREE.Color(0x7b8fc4),
};

export class Environment {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.lenScale = 1; // 昼と夜の長さの倍率（設定で変える）
    this.clock = 9; // 時刻（0〜24）。朝9時から始まる
    this.auto = true; // false にすると、時刻と天気が勝手に変わらなくなる（自動の動作確認で、条件をそろえるために使う）
    this.rain = 0; // 雨の強さ（0〜1。なめらかに変わる）
    this.raining = false;
    this.fogK = 0; // 霧の濃さ（0〜1。なめらかに変わる）
    this.foggy = false;
    this.fogTimer = 0; // 霧が晴れるまでの時間（秒）
    this.fogRng = mulberry32(77); // 霧を出すかの判定用（雨の乱数の並びを変えないよう、別にする）
    this.dayCount = 0; // 何日目か（0から）。季節の計算に使う
    this.weatherTimer = 150; // 次に天気が変わるまでの時間（秒）
    this.rng = mulberry32(2024);
    this.dark = 0; // 暗さ（0＝昼、1＝夜）
    this.tmp = new THREE.Color();
    this.seasonColor = new THREE.Color();
    this.fogGray = new THREE.Color();

    // 星（夜だけ見える）。空と一緒にカメラについてくる
    const starRng = mulberry32(5);
    const starPos = [];
    for (let i = 0; i < 260; i++) {
      const a = starRng() * Math.PI * 2;
      const e = 0.12 + starRng() * 1.35;
      starPos.push(Math.cos(a) * Math.cos(e) * 380, Math.sin(e) * 380, Math.sin(a) * Math.cos(e) * 380);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
    this.starMat = new THREE.PointsMaterial({ color: 0xfff6d8, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.stars.renderOrder = -9;
    this.stars.frustumCulled = false;
    world.sky.add(this.stars);
    this.clouds = world.sky.children[0];

    // 雨つぶ（小人のまわりにだけ降らせる）
    this.dropCount = 650;
    this.dropSeed = new Float32Array(this.dropCount * 3);
    for (let i = 0; i < this.dropCount * 3; i++) this.dropSeed[i] = this.rng();
    this.rainGeo = new THREE.BufferGeometry();
    this.rainGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(this.dropCount * 6), 3));
    this.rainMat = new THREE.LineBasicMaterial({ color: 0xd4e4f0, transparent: true, opacity: 0, depthWrite: false });
    this.rainMesh = new THREE.LineSegments(this.rainGeo, this.rainMat);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.visible = false;
    scene.add(this.rainMesh);
    this.fall = 0;

    this.fogNear0 = scene.fog.near;
    this.fogFar0 = scene.fog.far;
    this.baseFogNear = this.fogNear0;
    this.baseFogFar = this.fogFar0;
    this.apply(0, new THREE.Vector3());
  }

  /** 霧の距離の倍率（描く距離をちぢめるとき、遠くが急に消えないよう、霧もいっしょにちぢめる） */
  setFogScale(k) {
    this.baseFogNear = this.fogNear0 * k;
    this.baseFogFar = this.fogFar0 * k;
  }

  get isNight() {
    return this.clock < DAWN || this.clock >= DUSK;
  }

  /** 画面に出す、時間帯の名前 */
  get phaseName() {
    const h = this.clock;
    if (h < DAWN || h >= DUSK) return '夜';
    if (h < 7) return '明け方';
    if (h < 17) return '昼';
    return '夕方';
  }

  get weatherName() {
    return this.raining ? '雨' : this.foggy ? '霧' : '晴れ';
  }

  /** 季節（3日ごとに、春→夏→秋→冬） */
  get seasonIndex() {
    return Math.floor(this.dayCount / 3) % 4;
  }

  get seasonName() {
    return ['春', '夏', '秋', '冬'][this.seasonIndex];
  }

  setFog(on) {
    this.foggy = on;
    this.fogTimer = on ? 50 + this.fogRng() * 40 : 0;
  }

  setRain(on) {
    this.raining = on;
    this.weatherTimer = on ? 55 + this.rng() * 35 : 170 + this.rng() * 130;
  }

  update(dt, focus) {
    if (this.auto) {
      this.clock += dt / ((this.isNight ? HOUR_SECONDS_NIGHT : HOUR_SECONDS_DAY) * this.lenScale);
      if (this.clock >= 24) {
        this.clock -= 24;
        this.dayCount++;
      }
      this.weatherTimer -= dt;
      if (this.weatherTimer <= 0) {
        // 雨が上がったあと、ときどき霧が出る
        if (this.raining && !this.foggy && this.fogRng() < 0.35) this.setFog(true);
        this.setRain(!this.raining);
      }
      if (this.foggy) {
        this.fogTimer -= dt;
        if (this.fogTimer <= 0 || this.raining) this.setFog(false);
      }
    }
    this.rain = clamp(this.rain + (this.raining ? dt / 6 : -dt / 6), 0, 1);
    this.fogK = clamp(this.fogK + (this.foggy ? dt / 5 : -dt / 5), 0, 1);
    this.apply(dt, focus);
  }

  /** 時刻と天気に合わせて、光・空・霧の色を決める */
  apply(dt, focus) {
    const h = this.clock;
    // day：1＝昼、0＝夜。明け方（5〜7時）と夕方（17〜19時）で、なめらかに変わる
    const day = Math.min(smoothstep(DAWN - 0.3, 7, h), 1 - smoothstep(17, DUSK + 0.3, h));
    const glow = clamp(day * (1 - day) * 4, 0, 1); // 明け方・夕方の赤み
    const rain = this.rain;
    this.dark = 1 - day;
    const { sun, hemi, sky } = this.world;
    const tmp = this.tmp;

    sun.intensity = lerp(0.85, 2.6, day) * (1 - 0.4 * rain);
    sun.color.copy(C.sunNight).lerp(C.sunDay, day).lerp(C.sunDusk, glow * 0.7);
    hemi.intensity = lerp(1.0, 1.25, day) * (1 - 0.2 * rain);
    hemi.color.copy(C.hemiNight).lerp(C.hemiDay, day);

    tmp.copy(C.fogNight).lerp(C.fogDay, day).lerp(C.fogDusk, glow * 0.6);
    tmp.lerp(C.fogRain, rain * 0.6 * day);
    // 季節の色あい：夏はあたたかく、秋はだいだい、冬は青白く
    const SEASON_TINT = [0xe6f5d8, 0xfff3c4, 0xf2c88f, 0xd8e6f2][this.seasonIndex];
    tmp.lerp(this.seasonColor.set(SEASON_TINT), 0.16 * day);
    tmp.lerp(this.fogGray.set(0xc9d1d4), this.fogK * 0.7 * day);
    this.scene.fog.color.copy(tmp);
    this.scene.background.copy(tmp);
    this.scene.fog.near = this.baseFogNear * (1 - 0.35 * rain) * (1 - 0.85 * this.fogK);
    this.scene.fog.far = this.baseFogFar * (1 - 0.3 * rain) * (1 - 0.6 * this.fogK);

    tmp.copy(C.skyNight).lerp(C.skyDay, day).lerp(C.skyDusk, glow * 0.7);
    tmp.multiplyScalar(1 - 0.35 * rain);
    sky.material.color.copy(tmp);
    this.clouds.material.color.copy(tmp).multiplyScalar(1 - 0.25 * rain);
    this.starMat.opacity = clamp((1 - day) * 1.4 - 0.4, 0, 1) * (1 - rain);
    this.stars.visible = this.starMat.opacity > 0.01;

    // 雨つぶ：小人のまわり44四方に、ななめに降らせる
    this.rainMesh.visible = rain > 0.02;
    if (this.rainMesh.visible) {
      this.rainMat.opacity = 0.5 * rain;
      this.fall += dt * 34;
      const arr = this.rainGeo.attributes.position.array;
      const n = Math.floor(this.dropCount * rain);
      this.rainGeo.setDrawRange(0, n * 2);
      for (let i = 0; i < n; i++) {
        const sx = this.dropSeed[i * 3];
        const sy = this.dropSeed[i * 3 + 1];
        const sz = this.dropSeed[i * 3 + 2];
        const x = focus.x + (((sx * 44 + this.fall * 0.12) % 44) + 44) % 44 - 22;
        const z = focus.z + sz * 44 - 22;
        const y = focus.y + 26 - ((sy * 30 + this.fall) % 30);
        arr[i * 6] = x;
        arr[i * 6 + 1] = y;
        arr[i * 6 + 2] = z;
        arr[i * 6 + 3] = x + 0.12;
        arr[i * 6 + 4] = y - 1.1;
        arr[i * 6 + 5] = z;
      }
      this.rainGeo.attributes.position.needsUpdate = true;
    }
  }
}
