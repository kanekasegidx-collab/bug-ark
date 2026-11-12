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

  onChange(fn) {
    this.listeners.push(fn);
  }

  emit(id) {
    for (const fn of this.listeners) fn(id);
  }
}
