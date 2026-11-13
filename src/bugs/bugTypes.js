// 虫の種類ごとの設定。新しい虫を足すときは、ここに1つ追加する。
// 飼いならし方（taming）は、方式・好物・必要な量を設定として分けてあり、
// 方式ごとの処理は src/taming/ の中にある。
// 特有の動き（ability）の処理は src/bugs/abilities.js の中にある。
import { createPillbugModel } from './pillbug.js';
import { createBeetleModel } from './beetle.js';
import { createGrasshopperModel } from './grasshopper.js';
import { createButterflyModel } from './butterfly.js';
import { createAntModel } from './ant.js';
import { createMantisModel } from './mantis.js';
import { createSnailModel } from './snail.js';
import { createFireflyModel } from './firefly.js';
import { createSpiderModel } from './spider.js';
import { createHornetModel } from './hornet.js';
import { WORLD } from '../world.js';

/** 敵のすみか。アリの巣は地面にもり上がった土の山、カマキリは草むらの奥にいる */
export const LAIRS = {
  ant: { x: -24, z: 30 },
  mantis: { x: 36, z: -30 },
  spider: { x: 8, z: 44 },
  hornet: { x: -6, z: -46 },
};
const nearLair = (lair, max) => (x, z) => Math.hypot(x - lair.x, z - lair.z) < max;
/** すみかのまわりの空いている場所を返す（かならず、すみかの近くになる） */
const aroundLair = (lair, spread, margin) => (world, rng) => {
  for (let i = 0; i < 40; i++) {
    const a = rng() * Math.PI * 2;
    const d = 2 + rng() * spread;
    const x = lair.x + Math.cos(a) * d;
    const z = lair.z + Math.sin(a) * d;
    if (world.isFree(x, z, margin)) return { x, z };
  }
  return { x: lair.x, z: lair.z };
};
const awayFromLairs = (x, z) => !nearLair(LAIRS.ant, 14)(x, z) && !nearLair(LAIRS.mantis, 14)(x, z) && !nearLair(LAIRS.spider, 14)(x, z);

export const BUG_TYPES = {
  pillbug: {
    name: 'ダンゴムシ',
    sciName: 'Armadillidium vulgare', // 標本ラベル風の表示に使う学名
    createModel: createPillbugModel,
    count: 5, // マップに出す数
    // 出現場所。1匹目はスタート地点の近くに出して、すぐ出会えるようにする
    spawn: (world, rng, i) => (i === 0 ? { x: 10, z: 7 } : world.findSpot(rng, { margin: 2.5, minR: 16, maxR: 52 })),
    radius: 0.95, // 当たり判定の半径
    labelHeight: 2.0, // 名札を出す高さ
    seatHeight: 0.92, // 乗ったときの座る高さ
    hitHeight: 0.5, // 投げた物が当たる中心の高さ
    wanderSpeed: 0.9, // 野生のときの歩く速さ
    followSpeed: 9.4, // 仲間になってから、ついてくる速さ
    mountSpeed: 10.2, // 乗って移動する速さ（小人の走りより速い）
    rideable: true,
    combat: { damage: 2, cooldown: 1.2 }, // 仲間になってから、自分で敵と戦うときの強さ
    curlsWhenScared: true, // おどろくと丸くなる
    approachesFood: true, // 好物を持った小人に寄ってくる
    camLift: 1.45, // 乗ったときのカメラの高さ
    camDist: 1, // 乗ったときのカメラの距離（倍率）
    heroRadius: 3.0, // 乗ったとき、まわりの草を見えなくする半径
    ability: {
      id: 'roll', // 丸まって転がる
      speed: 15.5, // 転がる速さ
      ballRadius: 0.8, // 玉の半径（回転の見た目に使う）
      standHeight: 1.36, // 玉の上に立つ高さ
      // 転がってぶつかる攻撃：この速さ以上でぶつかると当たる
      ram: { id: 'roll', power: 3, minSpeed: 8 },
    },
    taming: {
      method: 'feed', // 餌で仲良くなる方式
      food: 'berry', // 好物
      amount: 5, // 仲間になるまでに必要な数
    },
  },

  beetle: {
    name: 'カブトムシ',
    sciName: 'Trypoxylus dichotomus',
    createModel: createBeetleModel,
    count: 3,
    // 大きな木の根元のまわりに出る
    spawn: (world, rng) =>
      world.findSpot(rng, {
        margin: 3.4,
        test: (x, z) => {
          const d = Math.hypot(x - WORLD.tree.x, z - WORLD.tree.z);
          return d > 22 && d < 38;
        },
      }),
    radius: 2.2,
    labelHeight: 3.9,
    seatHeight: 2.05,
    seatForward: 1.3, // 座る位置を、体の中心からどれだけ前にずらすか（胸の上に座る）
    hitHeight: 1.4,
    wanderSpeed: 0.8,
    followSpeed: 7.4,
    mountSpeed: 7.2, // 歩きはゆっくり。そのかわり飛べる
    rideable: true,
    curlsWhenScared: false,
    approachesFood: false,
    chargesWhenHit: true, // たたかれると怒って突進してくる
    combat: { damage: 4, cooldown: 1.1 },
    chargeSpeed: 6.4,
    camLift: 2.7,
    camDist: 1.55,
    heroRadius: 4.8,
    ability: {
      id: 'fly', // はばたいて飛ぶ
      speed: 13, // 飛ぶ速さ
      climb: 9, // 上がる速さ
      sink: 4.5, // 降りる速さ
      dive: 14, // Shiftを押しているときの、急いで降りる速さ
      maxAlt: 70, // 飛べる高さの上限（木の葉の茂みの下あたりまで）
      clearAlt: 5, // この高さより上なら、小さな障害物を通りこせる
      clearRadius: 4.5, // 通りこせる障害物の大きさ（半径）
      // 飛びながら大きな木の幹に向かうと、つかまって歩ける
      cling: { speed: 5.5, maxY: 96 },
    },
    // ツノでつき上げる攻撃（乗っているときに、Qキーか左クリック）
    attack: { id: 'horn', name: 'ツノでつき上げる', power: 3, reach: 2.4, cooldown: 0.75 },
    taming: {
      method: 'knockout', // 気絶させてから餌をあげる方式
      food: 'berry',
      amount: 3,
      // 道具や攻撃ごとの効き目（合計1.0で気絶）。punch＝素手、horn＝カブトムシのツノ、roll＝ダンゴムシの転がり
      stun: { pebble: 0.34, stick: 0.25, sporeBag: 0.6, punch: 0.1, horn: 0.5, roll: 0.4 },
      sleepSeconds: 35, // 気絶している時間
    },
  },

  grasshopper: {
    name: 'バッタ',
    sciName: 'Locusta migratoria',
    createModel: createGrasshopperModel,
    count: 3,
    spawn: (world, rng) => world.findSpot(rng, { margin: 2.5, minR: 22, maxR: 52, test: awayFromLairs }),
    radius: 1.1,
    labelHeight: 2.9,
    seatHeight: 1.75,
    hitHeight: 0.9,
    wanderSpeed: 1.4,
    followSpeed: 9.8,
    mountSpeed: 9.4,
    rideable: true,
    curlsWhenScared: false,
    approachesFood: false,
    combat: { damage: 2, cooldown: 0.9 },
    // すばやくて、小人が近づくと、はねて逃げる
    flees: { range: 7.5, speed: 10.5, seconds: 1.1 },
    camLift: 1.9,
    camDist: 1.15,
    heroRadius: 3.2,
    ability: {
      id: 'leap', // 大ジャンプ
      power: 21, // とび上がる勢い
      gravity: 24, // 落ちる速さ
      speed: 15, // 空中で進む速さ
      clearAlt: 3,
      clearRadius: 4.5,
    },
    taming: {
      method: 'trap', // 罠にかけてから餌をあげる方式
      food: 'leaf',
      amount: 3,
      lure: 15, // この距離までの罠に、さそわれて近づく
      holdSeconds: 45, // 罠にかかっている時間
    },
  },

  butterfly: {
    name: 'モンシロチョウ',
    sciName: 'Pieris rapae',
    createModel: createButterflyModel,
    count: 3,
    spawn: (world, rng) => world.findSpot(rng, { margin: 2.5, minR: 14, maxR: 48, test: awayFromLairs }),
    radius: 0.95,
    labelHeight: 3.2,
    seatHeight: 1.25,
    hitHeight: 1.0,
    wanderSpeed: 2.2,
    followSpeed: 9.8,
    mountSpeed: 5.5, // 地面を歩くのは苦手
    rideable: true,
    curlsWhenScared: false,
    approachesFood: false,
    // こわがりで、走って近づかれたり、すぐそばで動かれたりすると、飛んで逃げる
    flees: { range: 9, runSpeed: 6.8, closeRange: 3.8, speed: 8, seconds: 1.6 },
    flutters: { alt: 2.6, follow: 1.7 }, // 移動するときは、この高さをひらひら飛ぶ
    camLift: 1.7,
    camDist: 1.15,
    heroRadius: 3.0,
    ability: {
      id: 'hover', // ひらひら飛ぶ
      speed: 10, // 飛ぶ速さ
      climb: 6.5, // 上がる・下がる速さ
      maxAlt: 90,
      clearAlt: 5,
      clearRadius: 4.5,
    },
    taming: {
      method: 'patience', // 近くでじっと待つ方式
      amount: 10, // 仲間になるまでに、じっとしている秒数
      range: 7, // この距離より近くで待つ
    },
  },

  // ---- ここから下は、敵（仲間にはできない。攻撃で倒せて、しばらくするとまた出てくる）----
  ant: {
    name: 'アリ',
    sciName: 'Formica japonica',
    createModel: createAntModel,
    count: 4,
    spawn: aroundLair(LAIRS.ant, 6, 1.2),
    radius: 0.7,
    labelHeight: 1.8,
    hitHeight: 0.6,
    wanderSpeed: 1.8,
    rideable: false,
    hostile: {
      hp: 4, // 体力（棒なら2回、素手なら4回で倒せる）
      damage: 5, // かみつきの強さ（小人の体力は100）
      aggro: 12, // この距離まで近づくと、追いかけてくる
      speed: 6.6, // 追いかける速さ（小人の走りよりは遅い）
      cooldown: 1.3, // 次にかみつくまでの時間
      leash: 34, // すみかからこれ以上はなれると、あきらめて帰る
      respawn: 70, // 倒してから、また出てくるまでの時間
      drop: 'berry', // 倒すと落とす物
      hidesInRain: true, // 雨の間は、巣に帰って出てこない
    },
    taming: { method: 'none', amount: 1 },
  },

  mantis: {
    name: 'カマキリ',
    sciName: 'Tenodera aridifolia',
    createModel: createMantisModel,
    count: 1,
    spawn: aroundLair(LAIRS.mantis, 4, 2.6),
    radius: 1.9,
    labelHeight: 5.0,
    hitHeight: 1.8,
    wanderSpeed: 1.2,
    rideable: false,
    hostile: {
      hp: 26,
      damage: 22,
      aggro: 15,
      speed: 7.6,
      cooldown: 1.7,
      leash: 30,
      respawn: 150,
      drop: 'berry',
    },
    taming: { method: 'none', amount: 1 },
  },

  // ---- ここから下は、ためし版5で足した虫。記録の並び順を守るため、新しい虫はかならず末尾に足す ----
  snail: {
    name: 'カタツムリ',
    sciName: 'Euhadra peliomphala',
    createModel: createSnailModel,
    count: 2,
    // 水たまりのまわりの、しめった場所に出る
    spawn: (world, rng) =>
      world.findSpot(rng, {
        margin: 2.2,
        test: (x, z) => {
          const d = Math.hypot(x - WORLD.puddle.x, z - WORLD.puddle.z);
          return d > 15 && d < 27;
        },
      }),
    radius: 1.05,
    labelHeight: 2.9,
    seatHeight: 2.35,
    hitHeight: 1.0,
    wanderSpeed: 0.4,
    followSpeed: 4.6, // ついてくるのは、ゆっくり
    mountSpeed: 3.8,
    rideable: true,
    curlsWhenScared: true, // おどろくと殻にこもる
    approachesFood: true,
    camLift: 2.3,
    camDist: 1.15,
    heroRadius: 3.2,
    ability: {
      id: 'shell', // 殻にこもって身を守る
    },
    taming: { method: 'feed', food: 'leaf', amount: 4 },
  },

  firefly: {
    name: 'ホタル',
    sciName: 'Luciola cruciata',
    createModel: createFireflyModel,
    count: 3,
    spawn: (world, rng) => world.findSpot(rng, { margin: 2.5, minR: 12, maxR: 46, test: awayFromLairs }),
    nightOnly: true, // 野生のホタルは、夜にだけ出てくる
    glows: true, // まわりを照らす
    radius: 0.9,
    labelHeight: 2.9,
    seatHeight: 1.2,
    hitHeight: 1.0,
    wanderSpeed: 2.0,
    followSpeed: 9.8,
    mountSpeed: 5.5,
    rideable: true,
    curlsWhenScared: false,
    approachesFood: false,
    flees: { range: 9, runSpeed: 6.8, closeRange: 3.4, speed: 7.5, seconds: 1.5 },
    flutters: { alt: 2.3, follow: 1.9 },
    camLift: 1.7,
    camDist: 1.15,
    heroRadius: 3.0,
    ability: { id: 'hover', speed: 11, climb: 6.5, maxAlt: 90, clearAlt: 5, clearRadius: 4.5 },
    taming: { method: 'patience', amount: 8, range: 7 },
  },

  spider: {
    name: 'ハエトリグモ',
    sciName: 'Plexippus paykulli',
    createModel: createSpiderModel,
    count: 2,
    spawn: aroundLair(LAIRS.spider, 5, 1.8),
    radius: 1.25,
    labelHeight: 2.6,
    hitHeight: 0.9,
    wanderSpeed: 1.6,
    rideable: false,
    hostile: {
      hp: 12,
      damage: 12,
      aggro: 14,
      speed: 7.6,
      pounce: 17, // 少しはなれた所から、この速さでとびかかる
      cooldown: 1.5,
      leash: 32,
      respawn: 120,
      drop: 'mushroom',
    },
    taming: { method: 'none', amount: 1 },
  },

  hornet: {
    name: 'スズメバチ',
    sciName: 'Vespa mandarinia',
    createModel: createHornetModel,
    count: 2,
    spawn: aroundLair(LAIRS.hornet, 6, 1.5),
    radius: 1.1,
    labelHeight: 2.4,
    hitHeight: 1.1,
    wanderSpeed: 3.2,
    rideable: false,
    hostile: {
      hp: 8,
      damage: 14,
      aggro: 13, // 高い所を飛んでいるので、地面を歩いている小人には気づきにくい
      speed: 9.4,
      cooldown: 1.6,
      leash: 46,
      respawn: 150,
      drop: 'berry',
      flies: true, // 空を飛ぶ。飛んでいる小人も追いかける
      cruise: 17, // ふだん飛んでいる高さ
    },
    taming: { method: 'none', amount: 1 },
  },
};
