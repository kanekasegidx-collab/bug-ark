// 飼いならし方式「気絶」：道具で気絶させてから、眠っているうちに好物をあげる
// 虫ごとの設定（src/bugs/bugTypes.js の taming）で使う値：
//   food         … 好物
//   amount       … 仲間になるまでに必要な数
//   stun         … 道具ごとの効き目（1.0で気絶）。例：{ pebble: 0.34, stick: 0.25, sporeBag: 0.6 }
//   sleepSeconds … 気絶している時間
import { ITEMS } from '../items.js';

export const knockout = {
  id: 'knockout',

  getAction(bug, ctx) {
    const { food } = bug.def.taming;
    const foodName = ITEMS[food].name;
    if (!bug.isAsleep) return { hint: '強くて近づけない。石・棒・胞子袋で気絶させよう' };
    if (bug.isEating) return { hint: '眠ったまま、もぐもぐ食べている' };
    if (ctx.inventory.count(food) <= 0) return { hint: `眠っているうちに${foodName}をあげたい（${foodName}がない）` };
    return { key: 'KeyF', keyLabel: 'F', text: `眠っているうちに${foodName}をあげる` };
  },

  perform(bug, ctx) {
    const { food, amount } = bug.def.taming;
    if (!bug.isAsleep) return false;
    if (!ctx.inventory.remove(food, 1)) return false;
    bug.eatTimer = 1.0;
    bug.addTrust(1 / amount);
    return true;
  },

  update(bug, dt) {
    if (bug.isAsleep) {
      bug.sleepTimer -= dt;
      if (bug.sleepTimer <= 0 && !bug.pendingTame) {
        // 目をさます。信頼はそのまま残るので、もう一度気絶させれば続きから進められる
        bug.sleepTimer = 0;
        bug.stun = 0;
        bug.events.push('woke');
      }
    } else if (bug.stun > 0) {
      bug.stun = Math.max(0, bug.stun - dt * 0.02); // 時間がたつと、少しずつ回復する
    }
  },

  /** 石・棒・胞子袋が当たったとき */
  onHit(bug, toolId) {
    if (bug.isAsleep) return;
    const power = bug.def.taming.stun[toolId] || 0;
    bug.stun = Math.min(1, bug.stun + power);
    if (bug.stun >= 0.999) {
      bug.sleepTimer = bug.def.taming.sleepSeconds;
      bug.state = 'idle';
      bug.timer = 1;
      bug.events.push('knockedOut');
    } else {
      bug.provoke();
    }
  },
};
