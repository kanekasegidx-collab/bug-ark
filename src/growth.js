// 仲間の虫の成長：レベル・経験値・ステータスの割り振り
// 仲間になった虫は、戦うと経験値をもらい、レベルが上がるごとに「ポイント」が2つ手に入る。
// ポイントは、たいりょく・ちから・すばやさ に自由に割り振れる（画面の「仲間の成長」）。
// 野生の虫は成長しない。仲間になると、体力は「もとの体力 × ALLY_HP_MULT」からはじまる（敵のときとは別の数字）。

export const MAX_LEVEL = 20;
export const POINTS_PER_LEVEL = 2;
/** 仲間になると、もとの体力の何倍になるか（やられにくくして、気持ちよく戦えるように） */
export const ALLY_HP_MULT = 1.3;
/** 体力が0になったとき、ひんしで動けない時間（秒）。倒れても、いなくなりはしない */
export const FAINT_SECONDS = 20;
/** ひんしから立ち直るときの体力の割合 */
export const REVIVE_RATIO = 0.4;

export const STATS = [
  { id: 'hp', name: 'たいりょく', note: '体力が15%ふえる' },
  { id: 'pow', name: 'ちから', note: '攻撃が12%強くなる' },
  { id: 'spd', name: 'すばやさ', note: '歩く速さが5%ふえる' },
];

export const newGrowth = () => ({ level: 1, exp: 0, points: 0, alloc: { hp: 0, pow: 0, spd: 0 } });

/** 次のレベルまでに必要な経験値 */
export const expToNext = (level) => 16 + level * 12;

export const allyMaxHp = (def, g) => Math.round(def.hp * ALLY_HP_MULT * (1 + 0.06 * (g.level - 1) + 0.15 * g.alloc.hp));
export const damageMult = (g) => 1 + 0.04 * (g.level - 1) + 0.12 * g.alloc.pow;
export const speedMult = (g) => 1 + 0.01 * (g.level - 1) + 0.05 * g.alloc.spd;

/** 経験値を足す。上がったレベルの数を返す */
export function addExp(g, amount) {
  if (g.level >= MAX_LEVEL || amount <= 0) return 0;
  g.exp += amount;
  let ups = 0;
  while (g.level < MAX_LEVEL && g.exp >= expToNext(g.level)) {
    g.exp -= expToNext(g.level);
    g.level += 1;
    g.points += POINTS_PER_LEVEL;
    ups += 1;
  }
  if (g.level >= MAX_LEVEL) g.exp = 0;
  return ups;
}

/** 記録から読みこんだ成長の値を、安全な形に直す */
export function sanitizeGrowth(raw) {
  const g = newGrowth();
  if (!raw || typeof raw !== 'object') return g;
  const int = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.floor(Number(v) || 0)));
  g.level = int(raw.level, 1, MAX_LEVEL);
  g.exp = g.level >= MAX_LEVEL ? 0 : int(raw.exp, 0, expToNext(g.level) - 1);
  const a = raw.alloc || {};
  g.alloc = { hp: int(a.hp, 0, 99), pow: int(a.pow, 0, 99), spd: int(a.spd, 0, 99) };
  // 使えるポイントは、「レベルから決まる総数」からつかった数を引いたものを上限にする（記録のつくりまちがい対策）
  const total = (g.level - 1) * POINTS_PER_LEVEL;
  const used = g.alloc.hp + g.alloc.pow + g.alloc.spd;
  if (used > total) g.alloc = { hp: 0, pow: 0, spd: 0 };
  g.points = Math.max(0, Math.min(int(raw.points, 0, 999), total - (used > total ? 0 : used)));
  return g;
}
