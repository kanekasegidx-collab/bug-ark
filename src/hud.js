// 画面の表示（操作の案内・持ち物・道具作り・虫の名札と目印・お知らせ）
import { STATS, MAX_LEVEL, expToNext, traitsOf } from './growth.js';
import { ITEMS, ITEM_ORDER, RECIPES } from './items.js';
import { TOOLS } from './tools.js';
import { PIECES, PIECE_ORDER } from './build.js';

const $ = (id) => document.getElementById(id);

/** 案内に出しているキーの名前（'E' や 'Space'）を、キーの番号に直す */
function codeOfLabel(label) {
  if (!label) return null;
  if (/^[A-Z]$/.test(label)) return `Key${label}`;
  if (/^[0-9]$/.test(label)) return `Digit${label}`;
  if (label === 'Space') return 'Space';
  return null;
}

/** 名札の下段に出す内容を、虫の状態から決める。key は「内容が変わったか」の判定に使う。 */
function labelState(bug) {
  if (bug.tamed) {
    const hp = Math.max(0, Math.round((bug.hp / bug.maxHp) * 100));
    const lv = bug.growth.level;
    const text = bug.isFainted ? `ひんし のこり${Math.ceil(bug.faintT)}秒` : `なかま Lv${lv}${bug.order === 'stay' ? '・待機' : ''}`;
    return { key: `tamed-${bug.order}-${lv}-${hp}-${bug.isFainted ? Math.ceil(bug.faintT) : 0}`, tamed: true, text, hp: hp < 100 || bug.isFainted ? hp : undefined };
  }
  const steps = bug.trustSteps;
  // 体力のゲージは、襲ってくる虫・怒っている虫・けがをしている虫に出す
  const showHp = bug.isEnemy || bug.hp < bug.baseHp;
  const hp = showHp ? Math.max(0, Math.round((bug.hp / bug.baseHp) * 100)) : undefined;
  const base = { hostile: bug.isEnemy, hp };
  if (bug.trapTimer > 0) {
    const sec = Math.ceil(bug.trapTimer);
    return { ...base, key: `trap-${sec}-${steps.done}-${hp}`, steps, extra: `罠にかかった のこり${sec}秒` };
  }
  if (bug.def.taming.method === 'knockout') {
    if (bug.isAsleep) {
      const sec = Math.ceil(bug.sleepTimer);
      return { ...base, key: `sleep-${sec}-${steps.done}-${hp}`, steps, extra: `気絶中 のこり${sec}秒` };
    }
    const pct = Math.round(bug.stun * 100);
    return { ...base, key: `stun-${pct}-${steps.done}-${hp}-${bug.isEnemy ? 1 : 0}`, steps: steps.done > 0 ? steps : null, stun: pct };
  }
  return { ...base, key: `trust-${steps.done}-${hp}-${bug.isEnemy ? 1 : 0}`, steps };
}

export class Hud {
  constructor() {
    this.el = {
      hud: $('hud'),
      guide: $('guide-text'),
      help: $('help'),
      toasts: $('toasts'),
      labels: $('labels'),
      prompts: $('prompts'),
      itembar: $('itembar'),
      inventory: $('inventory'),
      inventoryList: $('inventory-list'),
      craft: $('craft'),
      craftList: $('craft-list'),
      dex: $('dex'),
      dexList: $('dex-list'),
      ach: $('ach'),
      achList: $('ach-list'),
      achCount: $('ach-count'),
      growth: $('growth'),
      growthList: $('growth-list'),
      build: $('build'),
      buildList: $('build-list'),
      buildNote: $('build-note'),
      overlay: $('overlay'),
      overlayNote: $('overlay-note'),
      startBtn: $('start-btn'),
      sens: $('sens'),
      clock: $('clock'),
      touch: $('touch'),
      stick: $('stick'),
      stickNub: $('stick-nub'),
      pauseBtn: $('pause-btn'),
      menuBtn: $('menu-btn'),
      sheet: $('sheet'),
      special: $('special'),
      hpFill: $('hp-fill'),
      hpNum: $('hp-num'),
      vitals: $('vitals'),
      hurt: $('hurt'),
      resetBtn: $('reset-btn'),
      sensOut: $('sens-out'),
    };
    this.promptKey = '';
    this.onKey = null; // 画面の案内やボタンを押したときに呼ばれる（引数はキーの名前）
    this.hpShown = -1;
    this.growthDirty = false;
    this.growthT = 0;
    this.onRename = null; // 仲間に名前をつけるときに呼ばれる（虫の番号）
    this.onSpend = null; // ポイントを割り振ったときに呼ばれる（虫の番号、ステータスの名前）
    this.guideText = '';
    this.slots = {};
    this.rows = {};
    this.craftRows = [];
    this.buildRows = [];
    this.buildKey = '';
    this.flagEls = new Map();
    this.labelEls = new Map();
    this.onCraft = null; // 道具作りの行をクリックしたときに呼ばれる

    for (const id of ITEM_ORDER) {
      const slot = document.createElement('div');
      slot.className = 'slot empty';
      if (ITEMS[id].crafted) slot.classList.add('crafted');
      slot.title = ITEMS[id].name;
      const keyBadge = TOOLS[id] ? `<em>${TOOLS[id].keyLabel}</em>` : '';
      slot.innerHTML = `${keyBadge}${ITEMS[id].icon}<b>0</b>`;
      // 道具の枠は、押して手に持てる（タッチ操作や、ドラッグで視点を回す環境のため）
      if (TOOLS[id]) slot.addEventListener('pointerdown', () => this.onKey && this.onKey(TOOLS[id].key));
      this.el.itembar.appendChild(slot);
      this.slots[id] = slot;

      const row = document.createElement('li');
      row.innerHTML = `<span class="inv-icon">${ITEMS[id].icon}</span><span class="inv-name">${ITEMS[id].name}</span><span class="inv-count">0</span><span class="inv-desc">${ITEMS[id].desc}</span>`;
      this.el.inventoryList.appendChild(row);
      this.rows[id] = row;
    }

    PIECE_ORDER.forEach((id, i) => {
      const def = PIECES[id];
      const row = document.createElement('li');
      row.innerHTML = `<kbd>${i + 1}</kbd><span class="inv-name">${def.name}</span><span class="craft-needs"></span><span class="inv-desc">${def.desc}</span>`;
      this.el.buildList.appendChild(row);
      this.buildRows.push(row);
    });

    RECIPES.forEach((recipe, i) => {
      const item = ITEMS[recipe.id];
      const row = document.createElement('li');
      row.innerHTML = `<span class="inv-icon">${item.icon}</span><span class="inv-name">${item.name}</span><kbd>${i + 1}</kbd><span class="craft-needs"></span><span class="inv-desc">${item.desc}</span>`;
      row.addEventListener('click', () => this.onCraft && this.onCraft(i));
      this.el.craftList.appendChild(row);
      this.craftRows.push(row);
    });
  }

  /** 持ち物の数を表示に反映する。changedId を渡すと、その枠が軽くはずむ。equipped は手に持っている道具。 */
  renderItems(inventory, changedId, equipped = null) {
    for (const id of ITEM_ORDER) {
      const n = inventory.count(id);
      const slot = this.slots[id];
      slot.querySelector('b').textContent = n;
      slot.classList.toggle('empty', n === 0);
      slot.classList.toggle('equipped', id === equipped);
      this.rows[id].querySelector('.inv-count').textContent = n;
      this.rows[id].classList.toggle('empty', n === 0);
    }
    RECIPES.forEach((recipe, i) => {
      const row = this.craftRows[i];
      row.classList.toggle('empty', !inventory.canCraft(recipe));
      row.querySelector('.craft-needs').replaceChildren(
        ...Object.entries(recipe.needs).map(([id, need]) => {
          const span = document.createElement('span');
          span.className = inventory.count(id) >= need ? 'ok' : 'short';
          span.textContent = `${ITEMS[id].name} ${inventory.count(id)}/${need}`;
          return span;
        })
      );
    });
    if (changedId) {
      const slot = this.slots[changedId];
      slot.classList.remove('bump');
      void slot.offsetWidth; // アニメーションをやり直すためのおまじない
      slot.classList.add('bump');
    }
  }

  /** 建築の一覧（どれを選んでいるか、材料が足りているか）を表示に反映する */
  renderBuild(builder, inventory) {
    const key = `${builder.active}|${builder.index}|${builder.reason}|${builder.note}|${PIECE_ORDER.map((id) => Object.keys(PIECES[id].needs).map((item) => inventory.count(item)).join(',')).join(';')}`;
    if (key === this.buildKey) return;
    this.buildKey = key;
    this.el.build.hidden = !builder.active;
    this.el.buildNote.textContent = builder.reason || builder.note;
    PIECE_ORDER.forEach((id, i) => {
      const row = this.buildRows[i];
      row.classList.toggle('selected', i === builder.index);
      row.classList.toggle('empty', !builder.canAfford(inventory, id));
      row.querySelector('.craft-needs').replaceChildren(
        ...Object.entries(PIECES[id].needs).map(([item, need]) => {
          const span = document.createElement('span');
          span.className = inventory.count(item) >= need ? 'ok' : 'short';
          span.textContent = `${ITEMS[item].name} ${inventory.count(item)}/${need}`;
          return span;
        })
      );
    });
  }

  /** 目印の旗の場所を、画面に出す。view は虫の目印と同じ形。 */
  updateFlag(item, view) {
    let rec = this.flagEls.get(item);
    if (!rec) {
      const el = document.createElement('div');
      el.className = 'tag pin flag';
      el.innerHTML = `<span class="tag-arrow">▲</span><span class="tag-name">${item.label || '旗'}</span><span class="tag-dist"></span>`;
      this.el.labels.appendChild(el);
      rec = { el, arrow: el.querySelector('.tag-arrow'), distEl: el.querySelector('.tag-dist'), dist: -1, shown: true };
      this.flagEls.set(item, rec);
    }
    const shown = view.mode !== 'hidden';
    if (shown !== rec.shown) {
      rec.shown = shown;
      rec.el.hidden = !shown;
    }
    if (!shown) return;
    const d = Math.round(view.dist);
    if (d !== rec.dist) {
      rec.dist = d;
      rec.distEl.textContent = `${d}歩`;
    }
    const edge = view.angle !== null;
    rec.arrow.hidden = !edge;
    if (edge) rec.arrow.style.transform = `rotate(${(view.angle + Math.PI / 2).toFixed(2)}rad)`;
    rec.el.style.transform = `translate(${view.x.toFixed(1)}px, ${view.y.toFixed(1)}px) translate(-50%, -50%)`;
  }

  removeFlag(item) {
    const rec = this.flagEls.get(item);
    if (rec) {
      rec.el.remove();
      this.flagEls.delete(item);
    }
  }

  /** 時間帯と天気の表示（内容が変わったときだけ書きかえる） */
  setClock(text) {
    if (text === this.clockText) return;
    this.clockText = text;
    this.el.clock.textContent = text;
  }

  /** タッチ操作用のボタンを出し、入力とつなぐ */
  enableTouch(input) {
    this.el.touch.hidden = false;
    this.el.help.hidden = true; // キーボードの案内は、じゃまになるので消す
    document.getElementById('app').classList.add('touch');
  }

  /** 画面のボタン（押しつづける／1回押す）を、入力とつなぐ */
  bindButtons(input) {
    for (const btn of this.el.touch.querySelectorAll('button[data-hold]')) {
      const set = (on) => (e) => {
        e.preventDefault();
        const code = btn.dataset.hold; // 乗っている虫によって変わる
        if (btn.dataset.holding && !on) input.hold(btn.dataset.holding, false);
        btn.dataset.holding = on ? code : '';
        if (on) input.hold(code, true);
        btn.classList.toggle('on', on);
      };
      btn.addEventListener('pointerdown', set(true));
      for (const type of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(type, set(false));
    }
    for (const btn of this.el.touch.querySelectorAll('button[data-tap]')) {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        input.press(btn.dataset.tap);
        this.toggleSheet(false);
      });
    }
    this.bindGrowth();
    // タッチでは、キーで閉じられないので、各画面に「閉じる」ボタンをつける
    for (const panel of document.querySelectorAll('#hud .panel')) {
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'panel-close';
      close.textContent = '✕ 閉じる';
      close.addEventListener('click', () => (panel.hidden = true));
      panel.prepend(close);
    }
    this.el.menuBtn.addEventListener('click', () => this.toggleSheet());
    this.el.pauseBtn.addEventListener('click', () => this.toggleSheet(false));
    input.onStick = (stick, active) => {
      this.el.stick.hidden = !active;
      if (!active) return;
      this.el.stick.style.transform = `translate(${stick.ox}px, ${stick.oy}px)`;
      this.el.stickNub.style.transform = `translate(${stick.x * 44}px, ${stick.y * 44}px)`;
    };
  }

  /** タッチ用のメニュー（持ち物・作る・号令など）を開く／閉じる */
  toggleSheet(open) {
    this.el.sheet.hidden = open === undefined ? !this.el.sheet.hidden : !open;
  }

  /** 虫に乗っているときだけ出る「特技」ボタン（押しているあいだ働く）。null で消す */
  setSpecial(info) {
    const key = info ? `${info.code}|${info.text}` : '';
    if (key === this.specialKey) return;
    this.specialKey = key;
    this.el.special.hidden = !info;
    if (info) {
      this.el.special.dataset.hold = info.code;
      this.el.special.textContent = info.text;
    }
  }

  /** 体力の表示を更新する（数字が変わったときだけ書きかえる） */
  setHp(hp, max) {
    const n = Math.ceil(hp);
    if (n === this.hpShown) return;
    this.hpShown = n;
    this.el.hpFill.style.width = `${Math.max(0, Math.min(100, (hp / max) * 100))}%`;
    this.el.hpNum.textContent = n;
    this.el.vitals.classList.toggle('low', hp / max < 0.3);
  }

  /** ダメージを受けたとき、画面のふちを赤く光らせる */
  flashHurt() {
    this.el.hurt.classList.remove('on');
    void this.el.hurt.offsetWidth;
    this.el.hurt.classList.add('on');
  }

  toggleInventory() {
    this.el.inventory.hidden = !this.el.inventory.hidden;
    if (!this.el.inventory.hidden) {
      this.closeExtras();
      this.el.craft.hidden = true;
    }
  }

  toggleCraft() {
    this.el.craft.hidden = !this.el.craft.hidden;
    if (!this.el.craft.hidden) {
      this.closeExtras();
      this.el.inventory.hidden = true;
    }
  }

  /** 図鑑を開く／閉じる */
  toggleDex(dex) {
    this.el.dex.hidden = !this.el.dex.hidden;
    if (!this.el.dex.hidden) {
      this.closeExtras();
      this.el.inventory.hidden = true;
      this.el.craft.hidden = true;
      this.el.growth.hidden = true;
      this.el.dexList.innerHTML = dex.html();
    }
  }

  closeExtras() {
    this.el.ach.hidden = true;
    const st = document.getElementById('settings');
    if (st) st.hidden = true;
  }

  /** 開いている画面をすべて閉じる（設定・実績を開く前に使う） */
  hidePanels() {
    for (const k of ['inventory', 'craft', 'dex', 'growth', 'ach']) this.el[k].hidden = true;
    const st = document.getElementById('settings');
    if (st) st.hidden = true;
  }

  /** 実績の画面を開く／閉じる */
  toggleAch(ach) {
    const open = this.el.ach.hidden;
    this.hidePanels();
    this.el.ach.hidden = !open;
    if (open) {
      this.el.achList.innerHTML = ach.html(this.placeTotal || 0);
      this.el.achCount.textContent = `${ach.done.size} / ${ach.total}`;
    }
  }

  /** 設定の画面を開く／閉じる */
  toggleSettings() {
    const st = document.getElementById('settings');
    if (!st) return;
    const open = st.hidden;
    this.hidePanels();
    st.hidden = !open;
  }

  /** 仲間の成長の画面を開く／閉じる */
  toggleGrowth(list) {
    this.el.growth.hidden = !this.el.growth.hidden;
    if (!this.el.growth.hidden) {
      this.closeExtras();
      this.el.inventory.hidden = true;
      this.el.craft.hidden = true;
      this.el.dex.hidden = true;
      this.renderGrowth(list);
    }
  }

  /** 開いている間だけ、数字が変わったときに（と、ときどき）書きかえる */
  refreshGrowth(list, dt = 1 / 60) {
    if (this.el.growth.hidden) return;
    this.growthT -= dt;
    if (this.growthDirty || this.growthT <= 0) this.renderGrowth(list);
  }

  renderGrowth(list) {
    this.growthDirty = false;
    this.growthT = 0.6;
    const rows = [];
    list.forEach((b, index) => {
      if (!b.tamed) return;
      const g = b.growth;
      const need = expToNext(g.level);
      const expPct = g.level >= MAX_LEVEL ? 100 : Math.round((g.exp / need) * 100);
      const hpPct = Math.max(0, Math.round((b.hp / b.maxHp) * 100));
      const stats = STATS.map(
        (st) => `<div class="gr-stat"><span class="gr-sn">${st.name}</span><span class="gr-sv">${g.alloc[st.id]}</span><span class="gr-sd">${st.note}</span><button type="button" data-bug="${index}" data-stat="${st.id}" ${g.points > 0 ? '' : 'disabled'} aria-label="${b.def.name}の${st.name}を上げる">＋</button></div>`
      ).join('');
      rows.push(`<li class="${g.points > 0 ? 'has-points' : ''}">
        <div class="gr-head"><strong>${b.nick ? `${b.nick}（${b.def.name}）` : b.def.name}</strong><button type="button" class="gr-rename" data-rename="${index}" aria-label="${b.def.name}に名前をつける">名前</button><span class="gr-lv">Lv ${g.level}${g.level >= MAX_LEVEL ? '（最高）' : ''}</span><span class="gr-pt">${g.points > 0 ? `ポイント ${g.points}` : ''}</span></div>
        <div class="gr-traits">${traitsOf(b.indiv).map((t) => `<span>${t}</span>`).join('') || '<span>ふつうの個体</span>'}<span>${(b.def.realCm * b.indiv.size).toFixed(1)}cm</span></div>
        <div class="gr-bars"><span class="stun-k">経験</span><span class="stun-bar"><b style="width:${expPct}%"></b></span><span class="stun-k">体力</span><span class="stun-bar ally"><b style="width:${hpPct}%"></b></span><span class="gr-hp">${Math.ceil(b.hp)}/${b.maxHp}</span></div>
        ${stats}
      </li>`);
    });
    this.el.growthList.innerHTML = rows.length ? rows.join('') : '<li class="empty"><span class="inv-desc">まだ仲間がいません。虫を仲間にしよう。</span></li>';
  }

  /** 成長の画面の「＋」ボタンを、ゲームとつなぐ */
  bindGrowth() {
    this.el.growthList.addEventListener('click', (e) => {
      const rn = e.target.closest('button[data-rename]');
      if (rn && this.onRename) return this.onRename(Number(rn.dataset.rename));
      const btn = e.target.closest('button[data-stat]');
      if (!btn || btn.disabled || !this.onSpend) return;
      this.onSpend(Number(btn.dataset.bug), btn.dataset.stat);
    });
  }

  closeCraft() {
    this.el.craft.hidden = true;
  }

  get craftOpen() {
    return !this.el.craft.hidden;
  }

  toggleHelp() {
    this.el.help.hidden = !this.el.help.hidden;
  }

  /** 感度のつまみと、入力まわりをつなぐ */
  bindSensitivity(input) {
    this.showSensitivity(input.sensitivity);
    this.el.sens.addEventListener('input', () => {
      this.showSensitivity(input.setSensitivity(parseFloat(this.el.sens.value)));
    });
  }

  showSensitivity(v) {
    this.el.sens.value = String(v);
    this.el.sensOut.textContent = v.toFixed(1);
  }

  setGuide(text) {
    // タッチのときは、キーの名前（「Rキーで」など）を、メニューや長押しの言い方にかえる
    if (this.el.touch && !this.el.touch.hidden) text = text.replace(/([A-Z])キー/g, (m, k) => ({ E: '長押し', R: '☰の「乗る」', F: '☰の「あげる」', C: '☰の「作る」', B: '☰の「建てる」', J: '☰の「図鑑」', L: '☰の「仲間の成長」' }[k] || '☰メニュー'));
    if (text === this.guideText) return;
    this.guideText = text;
    this.el.guide.textContent = text;
  }

  /** 画面下の「E 拾う」などの案内。内容が変わったときだけ書きかえる。 */
  setPrompts(list) {
    const key = list.map((p) => `${p.keyLabel || ''}|${p.text || p.hint}|${p.corner || ''}`).join('/');
    if (key === this.promptKey) return;
    this.promptKey = key;
    this.el.prompts.replaceChildren(
      ...list.map((p) => {
        const div = document.createElement('div');
        div.className = (p.keyLabel ? 'prompt' : 'prompt hint') + (p.corner ? ` corner-${p.corner}` : '');
        // 案内は、押しても同じ操作ができる（押しつづける操作は、画面右下のボタンを使う）
        const code = p.key || codeOfLabel(p.keyLabel);
        if (code) div.addEventListener('pointerdown', () => this.onKey && this.onKey(code));
        if (p.keyLabel) {
          const kbd = document.createElement('kbd');
          kbd.textContent = p.keyLabel;
          div.appendChild(kbd);
        }
        const span = document.createElement('span');
        span.textContent = p.text || p.hint;
        div.appendChild(span);
        return div;
      })
    );
  }

  toast(text, kind = '') {
    const div = document.createElement('div');
    div.className = `toast ${kind}`;
    div.textContent = text;
    this.el.toasts.appendChild(div);
    while (this.el.toasts.children.length > 3) this.el.toasts.firstChild.remove();
    setTimeout(() => div.classList.add('out'), 3400);
    setTimeout(() => div.remove(), 4000);
  }

  /**
   * 虫の名札。近くでは標本ラベル風の札（full）、遠くや画面の外では小さな目印（pin）になる。
   * view = { mode: 'full' | 'pin' | 'hidden', x, y, dist, angle }
   *   angle は、画面の外にいるときの方向（ラジアン）。画面内なら null。
   */
  updateBugLabel(bug, view) {
    let rec = this.labelEls.get(bug);
    if (!rec) {
      const el = document.createElement('div');
      el.className = 'tag';
      el.innerHTML = `<span class="tag-arrow">▲</span><span class="tag-name"></span><span class="tag-sci"></span><span class="tag-extra"></span><span class="tag-state"></span><span class="tag-dist"></span>`;
      el.querySelector('.tag-name').textContent = bug.def.name;
      el.querySelector('.tag-sci').textContent = bug.def.sciName;
      this.el.labels.appendChild(el);
      rec = {
        el,
        key: '',
        mode: 'full',
        dist: -1,
        arrow: el.querySelector('.tag-arrow'),
        extra: el.querySelector('.tag-extra'),
        state: el.querySelector('.tag-state'),
        distEl: el.querySelector('.tag-dist'),
      };
      this.labelEls.set(bug, rec);
    }
    const shownName = bug.nick || bug.def.name;
    if (rec.name !== shownName) {
      rec.name = shownName;
      rec.el.querySelector('.tag-name').textContent = shownName;
    }
    if (rec.mode !== view.mode) {
      rec.mode = view.mode;
      rec.el.hidden = view.mode === 'hidden';
      rec.el.classList.toggle('pin', view.mode === 'pin');
    }
    if (view.mode === 'hidden') return;

    const st = labelState(bug);
    if (st.key !== rec.key) {
      rec.key = st.key;
      rec.el.classList.toggle('tamed', !!st.tamed);
      rec.el.classList.toggle('hostile', !!st.hostile);
      if (st.tamed) {
        rec.state.textContent = st.text;
        if (st.hp !== undefined) rec.extra.innerHTML = `<span class="stun-k">体力</span><span class="stun-bar ally"><b style="width:${st.hp}%"></b></span>`;
        else rec.extra.replaceChildren();
      } else {
        rec.state.replaceChildren(
          ...(st.steps
            ? Array.from({ length: st.steps.total }, (_, i) => {
                const pip = document.createElement('i');
                if (i < st.steps.done) pip.className = 'on';
                return pip;
              })
            : [])
        );
        if (st.steps) rec.state.setAttribute('aria-label', `信頼 ${st.steps.done}/${st.steps.total}`);
        // 体力と、気絶（または状況）を、必要なものだけ並べて出す
        let html = '';
        if (st.hp !== undefined) html += `<span class="stun-k">体力</span><span class="stun-bar hp"><b style="width:${st.hp}%"></b></span>`;
        if (st.stun !== undefined) html += `<span class="stun-k">気絶</span><span class="stun-bar"><b style="width:${st.stun}%"></b></span>`;
        if (st.extra) html += `<span class="tag-note">${st.extra}</span>`;
        if (html) rec.extra.innerHTML = html;
        else rec.extra.replaceChildren();
      }
    }

    if (view.mode === 'pin') {
      const d = Math.round(view.dist);
      if (d !== rec.dist) {
        rec.dist = d;
        rec.distEl.textContent = `${d}歩`;
      }
      const edge = view.angle !== null;
      rec.arrow.hidden = !edge;
      if (edge) rec.arrow.style.transform = `rotate(${(view.angle + Math.PI / 2).toFixed(2)}rad)`;
      rec.el.style.transform = `translate(${view.x.toFixed(1)}px, ${view.y.toFixed(1)}px) translate(-50%, -50%)`;
    } else {
      rec.el.style.transform = `translate(${view.x.toFixed(1)}px, ${view.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }

  /** ハートがふわっと浮かぶ演出 */
  heart(x, y) {
    for (let i = 0; i < 3; i++) {
      const h = document.createElement('span');
      h.className = 'heart';
      h.textContent = '♥';
      h.style.left = `${x + (i - 1) * 16}px`;
      h.style.top = `${y}px`;
      h.style.animationDelay = `${i * 0.12}s`;
      this.el.labels.appendChild(h);
      setTimeout(() => h.remove(), 1500);
    }
  }

  showOverlay(mode, note = '') {
    this.el.overlay.hidden = false;
    this.el.overlay.dataset.mode = mode;
    this.el.startBtn.textContent = mode === 'pause' ? 'つづける' : 'はじめる';
    this.el.overlayNote.textContent = note;
    this.el.hud.classList.add('dim');
  }

  hideOverlay() {
    this.el.overlay.hidden = true;
    this.el.hud.classList.remove('dim');
  }
}
