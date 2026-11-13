// 飼いならし方式「気絶」：道具で気絶させてから、眠っているうちに好物をあげる
// 虫ごとの設定（src/bugs/bugTypes.js の taming）で使う値：
//   food         … 好物
//   amount       … 仲間になるまでに必要な数
//   stun         … 道具ごとの効き目（1.0で気絶）。例：{ pebble: 0.34, stick: 0.25, sporeBag: 0.6 }。書かなければ src/attacks.js の標準値
//   stunMult     … 気絶のしやすさの倍率（1より小さいほど、気絶しにくい）
//   sleepSeconds … 気絶している時間。眠っている相手に胞子袋を当てると、この時間まで回復する
import { ITEMS } from '../items.js';
import { ATTACKS } from '../attacks.js';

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

  /** 石・棒・胞子袋・虫の攻撃が当たったとき */
  onHit(bug, toolId) {
    const t = bug.def.taming;
    if (bug.isAsleep) {
      // 眠っている相手に胞子袋を当てると、眠りがもう一度ふかくなり、気絶している時間が元にもどる
      if (toolId === 'sporeBag' && bug.sleepTimer < t.sleepSeconds - 0.2) {
        bug.sleepTimer = t.sleepSeconds;
        bug.events.push('sleepRefreshed');
      }
      return;
    }
    const base = t.stun && t.stun[toolId] !== undefined ? t.stun[toolId] : ATTACKS[toolId] ? ATTACKS[toolId].stun : 0.1;
    bug.stun = Math.min(1, bug.stun + base * (t.stunMult ?? 1));
    if (bug.stun >= 0.999) {
      bug.sleepTimer = t.sleepSeconds;
      bug.state = 'idle';
      bug.timer = 1;
      bug.angryT = 0;
      bug.events.push('knockedOut');
    }
  },
};
