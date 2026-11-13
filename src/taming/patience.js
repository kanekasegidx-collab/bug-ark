// 飼いならし方式「根気」：近くでじっと動かずに待つと、少しずつ警戒をといてくれる
// 虫ごとの設定（src/bugs/bugTypes.js の taming）で使う値：
//   amount … 仲間になるまでに、じっとしている秒数
//   range  … この距離より近くで待つ
export const patience = {
  id: 'patience',

  getAction(bug) {
    if (bug.calming) return { hint: 'その調子。動かずに、じっと待とう' };
    return { hint: 'こわがり。走らずに近づいて、少しはなれた所でじっと待とう' };
  },

  perform() {
    return false;
  },

  update(bug, dt, ctx) {
    const pl = ctx.player;
    const t = bug.def.taming;
    const d = Math.hypot(pl.pos.x - bug.pos.x, pl.pos.z - bug.pos.z);
    const still = pl.hSpeed < 0.6 && pl.onGround && !pl.isMounted;
    bug.calming = d < t.range && still && bug.state !== 'flee' && !bug.pendingTame;
    if (bug.calming) {
      bug.addTrust(dt / t.amount);
      if (bug.pendingTame) bug.eatTimer = 0.6; // 少し間をおいて、仲間になる
    } else if (!bug.pendingTame && bug.trust > 0) {
      bug.trust = Math.max(0, bug.trust - dt * 0.015); // はなれていると、少しずつ忘れる
    }
  },

  /** 石や棒が当たったら、信頼をなくして逃げる */
  onHit(bug, toolId, ctx) {
    bug.trust = 0;
    bug.flee(ctx.player.pos.x, ctx.player.pos.z);
  },
};
