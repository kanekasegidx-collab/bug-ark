// 虫の種類ごとの設定。新しい虫を足すときは、ここに1つ追加する。
// すべての虫は、仲間にできる。飼いならし方（taming）は、方式・好物・必要な量を設定として分けてあり、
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
import { WORLD, BIOME_LAIRS } from '../world.js';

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

// 気性（性格）は、実際の虫をもとに決めている：
//   aggressive … 見つけると襲ってくる（アリ・カマキリ・スズメバチ・ハエトリグモ）
//   defensive  … 手を出さなければ無害。たたかれると反撃する（カブトムシ）
//   timid      … こわがりで、逃げる（バッタ・チョウ・ホタル）
//   passive    … 争わず、身をかためる（ダンゴムシ＝丸まる、カタツムリ＝殻にこもる）
// 数字の目安：小人の体力は100。歩く速さは、小人が歩き5.4・走り9.2。
export const BUG_TYPES = {
  pillbug: {
    name: 'ダンゴムシ',
    sciName: 'Armadillidium vulgare', // 標本ラベル風の表示に使う学名
    createModel: createPillbugModel,
    nature: 'passive', // 争わない。おどろくと丸くなって身を守る（丸まっている間は、ダメージが半分）
    wild: { rollAway: { delay: 0.8, seconds: 1.7, speed: 6 } }, // おどろくと、丸まってから転がって逃げる
    hp: 10, // 体力
    drop: 'berry', // 倒されたときに落とす物
    respawn: 90, // 倒されてから、また出てくるまでの時間
    count: 5, // マップに出す数
    // 出現場所。1匹目はスタート地点の近くに出して、すぐ出会えるようにする
    spawn: (world, rng, i) => (i === 0 ? { x: 10, z: 7 } : world.findSpot(rng, { margin: 2.5, minR: 16, maxR: 52 })),
    radius: 0.95, // 当たり判定の半径
    labelHeight: 2.0, // 名札を出す高さ
    seatHeight: 0.92, // 乗ったときの座る高さ
    hitHeight: 0.5, // 投げた物が当たる中心の高さ
    wanderSpeed: 1.0, // 野生のときの歩く速さ
    followSpeed: 7.0, // 仲間になってから、ついてくる速さ
    mountSpeed: 6.5, // 乗って歩く速さ（転がると15.5）
    rideable: true,
    combat: { damage: 2, cooldown: 1.2 }, // 仲間になってから、自分で敵と戦うときの強さ
    curlsWhenScared: true, // おどろくと丸くなる
    approachesFood: true, // 好物を持った小人に寄ってくる
    camLift: 1.45, // 乗ったときのカメラの高さ
    camDist: 1, // 乗ったときのカメラの距離（倍率）
    heroRadius: 3.0, // 乗ったとき、まわりの草を見えなくする半径
    cling: { speed: 3.5, maxY: 96 }, // 大きな木の幹につかまって歩く速さ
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
    nature: 'defensive', // 手を出さなければ無害。たたかれると、角で反撃してくる
    wild: { every: [9, 18], walk: { T: 2.6, H: 6, S: 3.5 } }, // ときどき、短く飛ぶ
    hp: 26,
    drop: 'berry',
    respawn: 120,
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
    followSpeed: 6.0,
    mountSpeed: 5.8, // 歩きはゆっくり。そのかわり飛べる
    rideable: true,
    curlsWhenScared: false,
    approachesFood: false,
    // たたかれて怒っている間だけ、追いかけて頭突きする
    retaliate: { damage: 6, cooldown: 1.6, speed: 6.4, seconds: 10, leash: 34, giveUp: 28 },
    combat: { damage: 4, cooldown: 1.1 },
    camLift: 2.7,
    camDist: 1.55,
    heroRadius: 4.8,
    cling: { speed: 5.5, maxY: 96 },
    ability: {
      id: 'fly', // はばたいて飛ぶ
      speed: 13, // 飛ぶ速さ
      climb: 9, // 上がる速さ
      sink: 4.5, // 降りる速さ
      dive: 14, // Shiftを押しているときの、急いで降りる速さ
      maxAlt: 70, // 飛べる高さの上限（木の葉の茂みの下あたりまで）
      clearAlt: 5, // この高さより上なら、小さな障害物を通りこせる
      clearRadius: 4.5, // 通りこせる障害物の大きさ（半径）
    },
    // ツノでつき上げる攻撃（乗っているときに、Qキーか左クリック）
    attack: { id: 'horn', name: 'ツノでつき上げる', power: 3, reach: 2.4, cooldown: 0.75 },
    taming: {
      method: 'knockout', // 気絶させてから餌をあげる方式
      food: 'berry',
      amount: 3,
      // 道具や攻撃ごとの効き目（合計1.0で気絶）。書いていないものは src/attacks.js の標準値
      stun: { pebble: 0.34, stick: 0.25, sporeBag: 0.6, punch: 0.1, horn: 0.5, roll: 0.4 },
      sleepSeconds: 35, // 気絶している時間
    },
  },

  grasshopper: {
    name: 'バッタ',
    sciName: 'Locusta migratoria',
    createModel: createGrasshopperModel,
    nature: 'timid', // こわがりで、すばやく跳ねて逃げる
    // 野生では、止まってはジャンプして進む。逃げるときは大ジャンプ
    wild: { stopAndGo: true, walk: { T: 0.8, H: 2.2, S: 5.2, gap: [0.5, 1.8] }, flee: { T: 1.1, H: 5, S: 15, gap: [0.05, 0.2] } },
    hp: 8,
    drop: 'leaf',
    respawn: 90,
    count: 3,
    spawn: (world, rng) => world.findSpot(rng, { margin: 2.5, minR: 22, maxR: 52, test: awayFromLairs }),
    radius: 1.1,
    labelHeight: 2.9,
    seatHeight: 1.75,
    hitHeight: 0.9,
    wanderSpeed: 1.4,
    followSpeed: 10,
    mountSpeed: 8.5,
    rideable: true,
    curlsWhenScared: false,
    approachesFood: false,
    combat: { damage: 2, cooldown: 0.9 },
    attack: { id: 'kick', name: '後ろ足でける', power: 2, reach: 2.4, cooldown: 0.8 },
    // すばやくて、小人が近づくと、はねて逃げる
    flees: { range: 7.5, speed: 10.5, seconds: 1.1 },
    camLift: 1.9,
    camDist: 1.15,
    heroRadius: 3.2,
    cling: { speed: 5, maxY: 96 },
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
    nature: 'timid', // とてもこわがり。戦う手段はなく、飛んで逃げる
    wild: { erratic: true }, // ふらふらと、ゆれながら飛ぶ
    hp: 4,
    drop: 'leaf',
    respawn: 90,
    count: 3,
    spawn: (world, rng) => world.findSpot(rng, { margin: 2.5, minR: 14, maxR: 48, test: awayFromLairs }),
    radius: 0.95,
    labelHeight: 3.2,
    seatHeight: 1.25,
    hitHeight: 1.0,
    wanderSpeed: 2.2,
    followSpeed: 8,
    mountSpeed: 3.5, // 地面を歩くのは苦手（飛ぶと9）
    rideable: true,
    curlsWhenScared: false,
    approachesFood: false,
    // こわがりで、走って近づかれたり、すぐそばで動かれたりすると、飛んで逃げる
    flees: { range: 9, runSpeed: 6.8, closeRange: 3.8, speed: 8, seconds: 1.6 },
    flutters: { alt: 2.6, follow: 1.7 }, // 移動するときは、この高さをひらひら飛ぶ（止まっているときは地面におりる）
    camLift: 1.7,
    camDist: 1.15,
    heroRadius: 3.0,
    cling: { speed: 4, maxY: 96 },
    ability: {
      id: 'hover', // ひらひら飛ぶ
      speed: 9, // 飛ぶ速さ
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

  // ---- ここから下は、敵（見つけると襲ってくる）。気絶させて餌をあげれば、仲間にもできる ----
  ant: {
    name: 'アリ',
    sciName: 'Formica japonica',
    createModel: createAntModel,
    nature: 'aggressive', // 集団で巣を守る。1匹がやられると、まわりの仲間も怒って集まる
    hp: 6, // 体力（棒なら3回、素手なら6回で倒せる）
    drop: 'berry', // 倒すと落とす物
    respawn: 70, // 倒してから、また出てくるまでの時間
    count: 4,
    spawn: aroundLair(LAIRS.ant, 6, 1.2),
    radius: 0.7,
    labelHeight: 1.8,
    hitHeight: 0.6,
    wanderSpeed: 2.6,
    followSpeed: 11, // アリは小さいのに、とても速い
    rideable: false,
    combat: { damage: 1.5, cooldown: 0.5 }, // 弱いけれど、すばやくかじる
    hostile: {
      damage: 5, // かみつきの強さ（小人の体力は100）
      aggro: 12, // この距離まで近づくと、追いかけてくる
      alert: 16, // 1匹が怒ると、この距離までの仲間も怒る
      speed: 6.6, // 追いかける速さ（小人の走りよりは遅い）
      cooldown: 1.3, // 次にかみつくまでの時間
      leash: 34, // すみかからこれ以上はなれると、あきらめて帰る
      hidesInRain: true, // 雨の間は、巣に帰って出てこない
    },
    // 甘い木の実が好物。弱いので、すぐ気絶する
    taming: { method: 'knockout', food: 'berry', amount: 2, stunMult: 1.5, sleepSeconds: 25 },
  },

  mantis: {
    name: 'カマキリ',
    sciName: 'Tenodera aridifolia',
    createModel: createMantisModel,
    nature: 'aggressive', // 待ちぶせの狩人。動くものに、鎌を一撃で振り下ろす
    wild: { every: [7, 15], walk: { T: 1.8, H: 3, S: 2.8 } }, // ときどき、羽ばたいて滑空する
    hp: 26,
    drop: 'berry',
    respawn: 150,
    count: 1,
    spawn: aroundLair(LAIRS.mantis, 4, 2.6),
    radius: 1.9,
    labelHeight: 5.0,
    seatHeight: 3.2,
    seatForward: 0.4,
    hitHeight: 1.8,
    wanderSpeed: 1.2,
    followSpeed: 7.0,
    mountSpeed: 7.0,
    rideable: true,
    combat: { damage: 6, cooldown: 1.4 }, // 仲間の中でいちばん強い
    attack: { id: 'scythe', name: '鎌でなぎはらう', power: 4, reach: 4.2, cooldown: 1.3 },
    // 実物のカマキリは、短い距離を滑るように飛ぶだけ。スタミナが切れたら滑空して降りる
    ability: {
      id: 'flutter',
      speed: 9, // 飛ぶ速さ（カブトムシは13）
      climb: 5, // 上がる速さ
      sink: 2.0, // 滑空で降りる速さ（カブトムシは4.5。ゆっくり滑る）
      dive: 9,
      maxAlt: 30, // 飛べる高さの上限（カブトムシは70）
      stamina: 6, // 羽ばたきつづけられる時間（秒）。切れたら滑空するだけ
      recharge: 0.8, // 地面にいる間に、スタミナがもどる速さ
      clearAlt: 3,
      clearRadius: 2.2,
    },
    camLift: 3.4,
    camDist: 1.6,
    heroRadius: 5.0,
    cling: { speed: 5, maxY: 96 },
    hostile: {
      damage: 22,
      aggro: 11, // 待ちぶせなので、気づく距離は短め
      speed: 7.6,
      cooldown: 1.7,
      leash: 30,
    },
    // 気絶しにくい。眠らせるには、胞子袋が頼り
    taming: { method: 'knockout', food: 'mushroom', amount: 4, stunMult: 0.6, sleepSeconds: 20 },
  },

  // ---- ここから下は、ためし版5で足した虫。記録の並び順を守るため、新しい虫はかならず末尾に足す ----
  snail: {
    name: 'カタツムリ',
    sciName: 'Euhadra peliomphala',
    createModel: createSnailModel,
    nature: 'passive', // 争わず、殻にこもる
    hp: 14,
    drop: 'leaf',
    respawn: 100,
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
    followSpeed: 2.6, // ついてくるのは、とてもゆっくり
    mountSpeed: 2.2,
    rideable: true,
    curlsWhenScared: true, // おどろくと殻にこもる
    approachesFood: true,
    combat: { damage: 0.8, cooldown: 1.5 },
    attack: { id: 'bash', name: '殻でぶつかる', power: 1, reach: 1.7, cooldown: 1.4 },
    camLift: 2.3,
    camDist: 1.15,
    heroRadius: 3.2,
    cling: { speed: 1.6, maxY: 96 },
    ability: {
      id: 'shell', // 殻にこもって身を守る
    },
    taming: { method: 'feed', food: 'leaf', amount: 4 },
  },

  firefly: {
    name: 'ホタル',
    sciName: 'Luciola cruciata',
    createModel: createFireflyModel,
    nature: 'timid', // 無害で、おとなしい。夜にだけ光って飛ぶ
    wild: { erratic: true },
    hp: 4,
    drop: 'mushroom',
    respawn: 90,
    count: 3,
    spawn: (world, rng) => world.findSpot(rng, { margin: 2.5, minR: 12, maxR: 46, test: awayFromLairs }),
    nightOnly: true, // 野生のホタルは、夜にだけ出てくる
    glows: true, // まわりを照らす
    radius: 0.9,
    labelHeight: 2.9,
    seatHeight: 1.2,
    hitHeight: 1.0,
    wanderSpeed: 2.0,
    followSpeed: 6.5,
    mountSpeed: 4.2,
    rideable: true,
    curlsWhenScared: false,
    approachesFood: false,
    combat: { damage: 0.5, cooldown: 1.2 },
    attack: { id: 'tap', name: '体当たり', power: 1, reach: 1.7, cooldown: 1.0 },
    flees: { range: 9, runSpeed: 6.8, closeRange: 3.4, speed: 7.5, seconds: 1.5 },
    flutters: { alt: 2.3, follow: 1.9 },
    camLift: 1.7,
    camDist: 1.15,
    heroRadius: 3.0,
    cling: { speed: 3.5, maxY: 96 },
    ability: { id: 'hover', speed: 6.5, climb: 6.5, maxAlt: 90, clearAlt: 5, clearRadius: 4.5 },
    taming: { method: 'patience', amount: 8, range: 7 },
  },

  spider: {
    name: 'ハエトリグモ',
    sciName: 'Plexippus paykulli',
    createModel: createSpiderModel,
    nature: 'aggressive', // 小さな獲物を狩る。気づいた相手に、ぴょんと跳びかかる
    wild: { every: [3, 8], walk: { T: 0.45, H: 1.6, S: 7 } }, // ときどき、ぴょんと跳ぶ
    hp: 12,
    drop: 'mushroom',
    respawn: 120,
    count: 2,
    spawn: aroundLair(LAIRS.spider, 5, 1.8),
    radius: 1.25,
    labelHeight: 2.6,
    seatHeight: 1.5,
    hitHeight: 0.9,
    wanderSpeed: 1.6,
    followSpeed: 12,
    mountSpeed: 11, // 速い（跳ぶと、もっと速い）
    rideable: true,
    combat: { damage: 3, cooldown: 0.8 },
    attack: { id: 'fang', name: '牙でかみつく', power: 2, reach: 2.4, cooldown: 0.7 },
    camLift: 2.0,
    camDist: 1.2,
    heroRadius: 3.4,
    cling: { speed: 7, maxY: 96 },
    ability: { id: 'leap', power: 17, gravity: 24, speed: 13, clearAlt: 3, clearRadius: 4.5 },
    hostile: {
      damage: 9,
      aggro: 10,
      speed: 7.6,
      pounce: 17, // 少しはなれた所から、この速さでとびかかる
      cooldown: 1.5,
      leash: 32,
    },
    taming: { method: 'knockout', food: 'leaf', amount: 3, stunMult: 0.8, sleepSeconds: 25 },
  },

  hornet: {
    name: 'スズメバチ',
    sciName: 'Vespa mandarinia',
    createModel: createHornetModel,
    nature: 'aggressive', // 巣に近づくものを、毒針でどこまでも追いかける。1匹が怒ると、仲間も集まる
    hp: 14,
    drop: 'berry',
    respawn: 150,
    count: 2,
    spawn: aroundLair(LAIRS.hornet, 6, 1.5),
    radius: 1.1,
    labelHeight: 2.4,
    seatHeight: 1.5,
    hitHeight: 1.1,
    wanderSpeed: 3.2,
    followSpeed: 16,
    mountSpeed: 5, // 地面を歩くのは苦手（飛ぶと18。いちばん速い）
    rideable: true,
    combat: { damage: 4, cooldown: 0.7 },
    attack: { id: 'sting', name: '毒針でさす', power: 2, reach: 2.4, cooldown: 0.6 },
    camLift: 1.9,
    camDist: 1.2,
    heroRadius: 3.2,
    cling: { speed: 7, maxY: 96 },
    flutters: { alt: 0, follow: 3.5 }, // 仲間になったあとは、低く飛んでついてくる
    ability: { id: 'fly', speed: 18, climb: 11, sink: 6, dive: 18, maxAlt: 70, clearAlt: 5, clearRadius: 4.5 },
    hostile: {
      damage: 14,
      aggro: 13, // 高い所を飛んでいるので、地面を歩いている小人には気づきにくい
      alert: 22,
      speed: 9.4,
      cooldown: 1.6,
      leash: 46,
      flies: true, // 空を飛ぶ。飛んでいる小人も追いかける
      cruise: 17, // ふだん飛んでいる高さ
    },
    taming: { method: 'knockout', food: 'berry', amount: 4, stunMult: 0.8, sleepSeconds: 20 },
  },

  // ---- ここから下は、バイオーム「南国の花だん」にだけいる、外国のアリ ----
  // （記録は一覧の並び順で保存しているので、新しい虫は、かならずこの一覧の末尾に足す）
  leafcutter: {
    name: 'ハキリアリ',
    sciName: 'Atta cephalotes',
    biome: 'tropic', // この虫がすむバイオーム（南国の花だん）
    // 赤茶色で、頭が大きい。切り取った葉を、頭の上にかかげて運ぶ
    createModel: (rng) => createAntModel(rng, { colors: { body: 0x7a3418, shine: 0xb8642e, jaw: 0x3a1a0c }, head: 1.3, jaw: 1.25, carry: true }),
    nature: 'defensive', // 葉を運ぶのにいそがしく、手を出さなければ無害。たたかれると、かみついてくる
    hp: 8,
    drop: 'leaf',
    respawn: 70,
    count: 6,
    spawn: aroundLair(BIOME_LAIRS.leafcutter, 8, 1.2),
    radius: 0.75,
    labelHeight: 1.9,
    hitHeight: 0.6,
    wanderSpeed: 2.2,
    followSpeed: 9.5,
    rideable: false,
    curlsWhenScared: false,
    approachesFood: true, // 好物（キノコ）を持った小人に寄ってくる
    trail: { lair: 'leafcutter' }, // 巣と植物の間を行き来して、葉を運ぶ
    gathers: { item: 'leaf', seconds: 45 }, // 仲間になると、ときどき葉っぱを運んできてくれる
    combat: { damage: 2.2, cooldown: 0.6 },
    retaliate: { damage: 4, cooldown: 1.2, speed: 6.0, seconds: 8, leash: 30, giveUp: 22 },
    // 巣の中でキノコを育てて食べるアリなので、キノコが大好物
    taming: { method: 'feed', food: 'mushroom', amount: 3 },
  },

  armyant: {
    name: 'グンタイアリ',
    sciName: 'Eciton burchellii',
    biome: 'tropic',
    // 明るい茶色で、頭が白っぽい。兵隊アリの大あごは、つり針のように長い
    createModel: (rng) => createAntModel(rng, { colors: { body: 0x8a4a1c, shine: 0xc9853a, jaw: 0xe8d9b0 }, head: 1.4, jaw: 2.6, paleHead: 0xd9b98a }),
    nature: 'aggressive', // 巣を作らず、群れで狩りをしながら移動する。見つかると、まとまって襲ってくる
    hp: 9,
    drop: 'berry',
    respawn: 70,
    count: 5,
    spawn: aroundLair(BIOME_LAIRS.armyant, 5, 1.2),
    radius: 0.8,
    labelHeight: 1.9,
    hitHeight: 0.6,
    wanderSpeed: 3.4,
    followSpeed: 12.5,
    rideable: false,
    combat: { damage: 3.2, cooldown: 0.45 }, // 仲間にすると、小さいのに一番の暴れんぼう
    hostile: {
      damage: 8,
      aggro: 14,
      alert: 20, // 1匹が怒ると、群れ全体が怒る
      speed: 7.4,
      cooldown: 1.0,
      leash: 40,
    },
    taming: { method: 'knockout', food: 'mushroom', amount: 2, stunMult: 1.1, sleepSeconds: 22 },
  },
};

// ---- 実物の大きさにそろえる ----
// 小人の身長を 1cm と決め、虫は実物の大きさ（鼻先から羽・脚の先までの長さ）にそろえる。
// 1cm = 1.4 の長さ（小人の背たけ）。モデルの元の長さ（modelLength）に対する倍率を、見た目と当たり判定にまとめてかける。
// ただし、乗れる虫は、小人よりあまり小さいと乗れないので、最低でも 2.0 の長さにする（そのぶん実物より大きい）。
export const UNITS_PER_CM = 1.4;
const MIN_RIDEABLE_LENGTH = 2.0;
const REAL_SIZE = {
  //            実物の長さcm, モデルの元の長さ
  pillbug: [1.2, 2.84],
  beetle: [6.0, 7.66], // ツノを含む
  grasshopper: [4.5, 4.31],
  butterfly: [4.0, 3.86], // はねを広げた前後の長さ
  ant: [0.7, 2.4],
  mantis: [8.0, 5.51],
  snail: [3.0, 3.14],
  firefly: [1.6, 4.35],
  spider: [0.9, 3.57], // 脚をふくむ
  hornet: [3.5, 3.77],
  leafcutter: [1.2, 2.5], // 大きめの働きアリ
  armyant: [1.3, 2.9], // 兵隊アリ（大あごをふくむ）
};
const SIZED = ['radius', 'labelHeight', 'seatHeight', 'seatForward', 'hitHeight', 'camLift', 'heroRadius'];
for (const [id, def] of Object.entries(BUG_TYPES)) {
  const [cm, modelLength] = REAL_SIZE[id];
  let length = cm * UNITS_PER_CM;
  if (def.rideable) length = Math.max(length, MIN_RIDEABLE_LENGTH);
  const k = length / modelLength;
  // もとの設定値は、この倍率をかける前の「元のモデル」に合わせて決めてある
  def.realCm = cm; // 実物の長さ
  def.size = k; // 元のモデルに対する倍率
  def.lengthUnits = length; // ゲーム内での長さ
  for (const key of SIZED) if (def[key] != null) def[key] *= k;
  if (def.camDist != null) def.camDist *= Math.sqrt(k);
  if (def.attack) def.attack.reach *= k;
  if (def.wild) {
    for (const key of ['walk', 'flee']) if (def.wild[key]) { def.wild[key].H *= k; def.wild[key].S *= k; }
    if (def.wild.rollAway) def.wild.rollAway.speed *= k;
  }
  if (def.ability) for (const key of ['ballRadius', 'standHeight', 'clearRadius']) if (def.ability[key] != null) def.ability[key] *= k;
}
