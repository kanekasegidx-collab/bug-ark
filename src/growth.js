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

export const allyMaxHp = (def, g, hpMult = 1) => Math.round(def.hp * hpMult * ALLY_HP_MULT * (1 + 0.06 * (g.level - 1) + 0.15 * g.alloc.hp));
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

// ---- 個体差 ----
// 同じ種類の虫でも、1匹ごとに大きさ・体力・力・速さが少しちがう（生まれつき）。
// 場所と種類から決まるので、記録しなくても、毎回おなじ個体はおなじ性質になる。
// 大きい個体は体力と力が高く、足は少しおそい。逆に小さい個体は、すばしっこい。
export function makeIndividual(typeId, x, z) {
  let h = 2166136261;
  for (const ch of `${typeId}:${Math.round(x * 10)}:${Math.round(z * 10)}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const next = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return ((h >>> 0) % 100000) / 100000;
  };
  const gauss = () => (next() + next() + next() - 1.5) / 1.5; // -1〜1 のかたよった乱数（まん中が多い）
  const size = 1 + gauss() * 0.12;
  const hp = 1 + (size - 1) * 1.1 + gauss() * 0.09;
  const pow = 1 + (size - 1) * 0.9 + gauss() * 0.09;
  const spd = 1 - (size - 1) * 0.5 + gauss() * 0.07;
  const clampTo = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  return { size: clampTo(size, 0.86, 1.14), hp: clampTo(hp, 0.8, 1.25), pow: clampTo(pow, 0.82, 1.22), spd: clampTo(spd, 0.88, 1.14) };
}

/** 個体の特徴を、短い言葉にする（目立つものだけ） */
export function traitsOf(ind) {
  const t = [];
  if (ind.size >= 1.07) t.push('大きめ');
  else if (ind.size <= 0.93) t.push('小さめ');
  if (ind.hp >= 1.1) t.push('丈夫');
  else if (ind.hp <= 0.9) t.push('ひ弱');
  if (ind.pow >= 1.1) t.push('力持ち');
  else if (ind.pow <= 0.9) t.push('非力');
  if (ind.spd >= 1.07) t.push('俊足');
  else if (ind.spd <= 0.93) t.push('のんびり');
  return t;
}
