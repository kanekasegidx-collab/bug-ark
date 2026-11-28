// 持ち物（素材ごとの所持数）
export class Inventory {
  constructor() {
    this.counts = {};
    this.listeners = [];
  }

  count(id) {
    return this.counts[id] || 0;
  }

  add(id, n = 1) {
    this.counts[id] = this.count(id) + n;
    this.emit(id);
  }

  /** 足りなければ何もせず false を返す */
  remove(id, n = 1) {
    if (this.count(id) < n) return false;
    this.counts[id] -= n;
    this.emit(id);
    return true;
  }

  /** レシピの材料がそろっているか */
  canCraft(recipe) {
    return Object.entries(recipe.needs).every(([id, n]) => this.count(id) >= n);
  }

  /** 材料を使って道具を1つ作る。材料が足りなければ何もせず false を返す */
  craft(recipe) {
    if (!this.canCraft(recipe)) return false;
    for (const [id, n] of Object.entries(recipe.needs)) this.remove(id, n);
    this.add(recipe.id, 1);
    return true;
  }

  /** いまの数を、そのまま写し取る（通信プレイで、操作の前後の差を求めるのに使う） */
  snapshot() {
    return { ...this.counts };
  }

  /** 数を、まるごと置きかえる */
  setAll(counts) {
    this.counts = { ...counts };
    this.emit(null);
  }

  /** 操作の前後の「差」を足す（通信プレイ：ホストで起きた増減を、ゲストの持ち物に反映する） */
  applyDelta(delta) {
    for (const [id, n] of Object.entries(delta || {})) {
      if (!Number.isFinite(n) || n === 0) continue;
      this.counts[id] = Math.max(0, this.count(id) + n);
      this.emit(id);
    }
  }

  onChange(fn) {
    this.listeners.push(fn);
  }

  emit(id) {
    for (const fn of this.listeners) fn(id);
  }
}
