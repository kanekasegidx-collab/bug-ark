// 飼いならし方式の一覧。
// 新しい方式（気絶・罠・根気など）は、feed.js と同じ形のファイルを作って、ここに登録する。
// 各方式が持つもの：
//   getAction(bug, ctx) … 今できる操作（キーと文言）か、できない理由のヒントを返す
//   perform(bug, ctx)   … 操作を実行する。信頼を上げるときは bug.addTrust(量) を呼ぶ
//   update(bug, dt, ctx)… 毎フレームの処理（必要な方式だけ）
//   onHit(bug, toolId, ctx) … 石・棒・胞子袋が当たったときの反応
// 虫ごとにどの方式を使うかは、src/bugs/bugTypes.js の taming.method で決まる。
import { feed } from './feed.js';
import { knockout } from './knockout.js';
import { trap } from './trap.js';
import { patience } from './patience.js';

/** 敵など、仲間にできない虫のための「何もしない」方式 */
const none = {
  id: 'none',
  getAction: () => null,
  perform: () => false,
  update() {},
  onHit() {},
};

export const TAMING_METHODS = {
  feed,
  knockout,
  trap,
  patience,
  none,
};

export function getTamingMethod(def) {
  return TAMING_METHODS[def.taming.method];
}
