// 飼いならし方式「罠」：草の罠をしかけて、はなれて待つ。かかっているうちに好物をあげる
// 虫ごとの設定（src/bugs/bugTypes.js の taming）で使う値：
//   food        … 好物
//   amount      … 仲間になるまでに必要な数
//   lure        … この距離までの罠に、さそわれて近づく
//   holdSeconds … 罠にかかっている時間
import { ITEMS } from '../items.js';

const PLAYER_TOO_CLOSE = 5; // 小人がこれより近くにいると、警戒して罠に近づかない

export const trap = {
  id: 'trap',

  getAction(bug, ctx) {
    const { food } = bug.def.taming;
    const foodName = ITEMS[food].name;
    if (bug.trapTimer <= 0) return { hint: 'すばやくて近づけない。草の罠をしかけて、はなれて待とう' };
    if (bug.isEating) return { hint: 'もぐもぐ食べている' };
    if (ctx.inventory.count(food) <= 0) return { hint: `罠にかかっているうちに${foodName}をあげたい（${foodName}がない）` };
    return { key: 'KeyF', keyLabel: 'F', text: `罠にかかっているうちに${foodName}をあげる` };
  },

  perform(bug, ctx) {
    const { food, amount } = bug.def.taming;
    if (bug.trapTimer <= 0) return false;
    if (!ctx.inventory.remove(food, 1)) return false;
    bug.eatTimer = 1.0;
    bug.addTrust(1 / amount);
    return true;
  },

  update(bug, dt, ctx) {
    const pl = ctx.player;
    if (bug.trapTimer > 0) {
      bug.trapTimer -= dt;
      if (bug.trapTimer <= 0 && !bug.pendingTame) {
        // 罠をこわして逃げる。信頼はそのまま残る
        bug.trapTimer = 0;
        if (bug.trapItem) ctx.pickups.remove(bug.trapItem);
        bug.trapItem = null;
        bug.events.push('escaped');
        bug.flee(pl.pos.x, pl.pos.z);
      }
      return;
    }
    if (bug.state === 'flee') {
      bug.lure = null;
      return;
    }
    // しかけてある罠を探す（小人が近くにいる間は、警戒して近づかない）
    if (bug.lure && (bug.lure.taken || bug.lure.locked || !ctx.pickups.list.includes(bug.lure))) bug.lure = null;
    if (!bug.lure) {
      let best = null;
      let bestD = bug.def.taming.lure;
      for (const it of ctx.pickups.list) {
        if (it.id !== 'trap' || it.taken || it.locked) continue;
        const d = Math.hypot(it.x - bug.pos.x, it.z - bug.pos.z);
        if (d < bestD && Math.hypot(it.x - pl.pos.x, it.z - pl.pos.z) > PLAYER_TOO_CLOSE) {
          bestD = d;
          best = it;
        }
      }
      bug.lure = best;
    }
    const lure = bug.lure;
    if (!lure) return;
    if (Math.hypot(lure.x - pl.pos.x, lure.z - pl.pos.z) <= PLAYER_TOO_CLOSE) {
      bug.lure = null;
      return;
    }
    bug.moveToward(lure.x, lure.z, 2.4, dt);
    if (Math.hypot(lure.x - bug.pos.x, lure.z - bug.pos.z) < 0.7) {
      bug.trapTimer = bug.def.taming.holdSeconds;
      bug.trapItem = lure;
      lure.locked = true;
      bug.lure = null;
      bug.state = 'idle';
      bug.timer = 1;
      bug.events.push('trapped');
    }
  },

  /** 石や棒が当たったら、おどろいて逃げる */
  onHit(bug, toolId, ctx) {
    if (bug.trapTimer <= 0) bug.flee(ctx.player.pos.x, ctx.player.pos.z);
  },
};
