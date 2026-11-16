// 虫の図鑑：見つけた虫・仲間にした虫を記録する。実物の大きさや気性も、見つけると読めるようになる。
// （ゆくゆく、場所ごとの虫（バイオーム）や物語を足しても、ここに載せられる作り）
import { BUG_TYPES } from './bugs/bugTypes.js';
import { ITEMS } from './items.js';

const SEEN_RANGE = 24; // この距離までに入った虫を「見つけた」とする

const NATURE = {
  aggressive: '攻撃的（見つけると襲ってくる）',
  defensive: '防衛（手を出さなければ無害。たたくと反撃）',
  timid: 'おくびょう（近づくと逃げる）',
  passive: 'おだやか（争わず、身をかためる）',
};

/** 仲間にする方法を、ひとことで */
function tamingText(def) {
  const t = def.taming;
  const food = t.food ? ITEMS[t.food].name : '';
  switch (t.method) {
    case 'feed': return `${food}を ${t.amount}回あげる`;
    case 'knockout': return `気絶させて、眠っているうちに${food}を ${t.amount}回`;
    case 'trap': return `草の罠でつかまえて、${food}を ${t.amount}回`;
    case 'patience': return `走らずに近づいて、${t.amount}秒じっと待つ`;
    default: return '？';
  }
}

export class Dex {
  constructor() {
    this.seen = new Set();
    this.tamed = new Set();
    this.best = {}; // 虫ごとの、最高レベル
    this.events = []; // 新しく載ったときの知らせ（{ id, kind }）
  }

  /** 近くにいる虫を見つけたことにする（見つけた・仲間にした・最高レベルを記録） */
  update(bugs, player) {
    for (const b of bugs) {
      if (b.dead) continue;
      const id = b.typeId;
      if (b.tamed) {
        if (!this.tamed.has(id)) {
          this.tamed.add(id);
          this.events.push({ id, kind: 'tamed' });
        }
        if (!this.seen.has(id)) this.seen.add(id);
        if ((this.best[id] || 0) < b.growth.level) this.best[id] = b.growth.level;
      } else if (!this.seen.has(id) && Math.hypot(b.pos.x - player.pos.x, b.pos.z - player.pos.z) < SEEN_RANGE && !b.dayHidden) {
        this.seen.add(id);
        this.events.push({ id, kind: 'seen' });
      }
    }
  }

  toSave() {
    return { seen: [...this.seen], tamed: [...this.tamed], best: this.best };
  }

  load(raw) {
    if (!raw || typeof raw !== 'object') return;
    const ok = (id) => typeof id === 'string' && BUG_TYPES[id];
    for (const id of Array.isArray(raw.seen) ? raw.seen : []) if (ok(id)) this.seen.add(id);
    for (const id of Array.isArray(raw.tamed) ? raw.tamed : []) if (ok(id)) { this.tamed.add(id); this.seen.add(id); }
    for (const [id, lv] of Object.entries(raw.best || {})) if (ok(id) && Number.isFinite(lv)) this.best[id] = Math.min(99, Math.max(1, Math.floor(lv)));
  }

  /** 図鑑の画面の中身（HTMLの文字列） */
  html() {
    const ids = Object.keys(BUG_TYPES);
    const cards = ids.map((id) => {
      const def = BUG_TYPES[id];
      if (!this.seen.has(id)) {
        return `<li class="dx locked"><div class="dx-name">？？？</div><div class="dx-note">まだ見つけていない虫</div></li>`;
      }
      const tamed = this.tamed.has(id);
      return `<li class="dx ${tamed ? 'got' : ''}">
        <div class="dx-name">${def.name}${tamed ? `<span class="dx-badge">仲間 最高Lv${this.best[id] || 1}</span>` : ''}</div>
        <div class="dx-sci">${def.sciName}</div>
        <div class="dx-row"><b>大きさ</b>実物は約 ${def.realCm} cm</div>
        <div class="dx-row"><b>気性</b>${NATURE[def.nature] || ''}</div>
        <div class="dx-row"><b>体力</b>${def.hp}（仲間になると ${Math.round(def.hp * 1.3)}）</div>
        <div class="dx-row"><b>仲間に</b>${tamingText(def)}</div>
      </li>`;
    });
    return `<li class="dx-sum">見つけた ${this.seen.size}/${ids.length}・仲間にした ${this.tamed.size}/${ids.length}</li>${cards.join('')}`;
  }
}
