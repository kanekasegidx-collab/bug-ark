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

  onChange(fn) {
    this.listeners.push(fn);
  }

  emit(id) {
    for (const fn of this.listeners) fn(id);
  }
}
