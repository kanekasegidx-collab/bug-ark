// 飼いならし方式「餌」：好物をあげ続けて、信頼ゲージをためる
import { ITEMS } from '../items.js';

export const feed = {
  id: 'feed',

  /** 今この虫にできる操作を返す。できないときは、理由のヒントだけを返す。 */
  getAction(bug, ctx) {
    const { food } = bug.def.taming;
    const foodName = ITEMS[food].name;
    if (bug.isCurled) return { hint: '丸くなっている。落ち着くまで待とう' };
    if (bug.isEating) return { hint: 'もぐもぐ食べている' };
    if (ctx.inventory.count(food) <= 0) return { hint: `${foodName}があれば仲良くなれそう` };
    return { key: 'KeyF', keyLabel: 'F', text: `${foodName}をあげる` };
  },

  /** 操作を実行する */
  perform(bug, ctx) {
    const { food, amount } = bug.def.taming;
    if (!ctx.inventory.remove(food, 1)) return false;
    bug.startEating();
    bug.addTrust(1 / amount);
    return true;
  },

  /** 毎フレームの処理（餌方式では何もしない。「根気」方式などで使う想定） */
  update() {},

  /** 石や棒などが当たったとき。餌で仲良くなる虫は、おどろくだけで気絶はしない。 */
  onHit(bug) {
    bug.startle(4);
  },
};
