// 虫の種類ごとの設定。新しい虫を足すときは、ここに1つ追加する。
// 飼いならし方（taming）は、方式・好物・必要な量を設定として分けてあり、
// 方式ごとの処理は src/taming/ の中にある。
import { createPillbugModel } from './pillbug.js';

export const BUG_TYPES = {
  pillbug: {
    name: 'ダンゴムシ',
    sciName: 'Armadillidium vulgare', // 標本ラベル風の表示に使う学名
    createModel: createPillbugModel,
    count: 5, // マップに出す数
    radius: 0.95, // 当たり判定の半径
    labelHeight: 2.0, // 名札を出す高さ
    seatHeight: 0.92, // 乗ったときの座る高さ
    wanderSpeed: 0.9, // 野生のときの歩く速さ
    followSpeed: 6.8, // 仲間になってから、ついてくる速さ
    mountSpeed: 8.6, // 乗って移動する速さ（小人の走りより速い）
    rideable: true,
    curlsWhenScared: true, // おどろくと丸くなる
    taming: {
      method: 'feed', // 餌で仲良くなる方式
      food: 'berry', // 好物
      amount: 5, // 仲間になるまでに必要な数
    },
  },
};
