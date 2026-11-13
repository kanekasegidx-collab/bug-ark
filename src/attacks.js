// 攻撃・道具ごとの「ダメージ」と「気絶のさせやすさ」。
// 道具（石・棒・胞子袋・素手）も、虫の攻撃（ツノ・鎌・針など）も、ここで同じ物差しで決める。
//   damage … 相手の体力をどれだけへらすか
//   stun   … 気絶方式の虫に当てたとき、気絶ゲージをどれだけためるか（1.0で気絶）。虫ごとの倍率は taming.stunMult
export const ATTACKS = {
  // 道具
  punch: { damage: 1, stun: 0.1 },
  stick: { damage: 2, stun: 0.25 },
  pebble: { damage: 2, stun: 0.34 },
  sporeBag: { damage: 0, stun: 0.6 },
  // 虫の攻撃（強い順に、鎌 > ツノ > 転がり > 針 > けり > かみつき ...）
  scythe: { damage: 7, stun: 0.55 }, // カマキリ：鎌でなぎはらう
  horn: { damage: 4, stun: 0.5 }, // カブトムシ：ツノでつき上げる
  roll: { damage: 3, stun: 0.4 }, // ダンゴムシ：転がってぶつかる
  sting: { damage: 5, stun: 0.3 }, // スズメバチ：毒針でさす
  kick: { damage: 3, stun: 0.25 }, // バッタ：後ろ足でける
  fang: { damage: 3.5, stun: 0.3 }, // ハエトリグモ：牙でかみつく
  nip: { damage: 1.5, stun: 0.15 }, // アリ：かじる
  bash: { damage: 1, stun: 0.12 }, // カタツムリ：殻でぶつかる
  tap: { damage: 0.8, stun: 0.08 }, // ホタル：体当たり
};

export const HIT_DAMAGE = Object.fromEntries(Object.entries(ATTACKS).map(([k, v]) => [k, v.damage]));
