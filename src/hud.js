// 画面の表示（操作の案内・持ち物・虫の名札・お知らせ）
import { ITEMS, ITEM_ORDER } from './items.js';

const $ = (id) => document.getElementById(id);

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
      overlay: $('overlay'),
      overlayNote: $('overlay-note'),
      startBtn: $('start-btn'),
    };
    this.promptKey = '';
    this.guideText = '';
    this.slots = {};
    this.rows = {};
    this.labelEls = new Map();

    for (const id of ITEM_ORDER) {
      const slot = document.createElement('div');
      slot.className = 'slot empty';
      slot.title = ITEMS[id].name;
      slot.innerHTML = `${ITEMS[id].icon}<b>0</b>`;
      this.el.itembar.appendChild(slot);
      this.slots[id] = slot;

      const row = document.createElement('li');
      row.innerHTML = `<span class="inv-icon">${ITEMS[id].icon}</span><span class="inv-name">${ITEMS[id].name}</span><span class="inv-count">0</span><span class="inv-desc">${ITEMS[id].desc}</span>`;
      this.el.inventoryList.appendChild(row);
      this.rows[id] = row;
    }
  }

  /** 持ち物の数を表示に反映する。changedId を渡すと、その枠が軽くはずむ。 */
  renderItems(inventory, changedId) {
    for (const id of ITEM_ORDER) {
      const n = inventory.count(id);
      const slot = this.slots[id];
      slot.querySelector('b').textContent = n;
      slot.classList.toggle('empty', n === 0);
      this.rows[id].querySelector('.inv-count').textContent = n;
      this.rows[id].classList.toggle('empty', n === 0);
    }
    if (changedId) {
      const slot = this.slots[changedId];
      slot.classList.remove('bump');
      void slot.offsetWidth; // アニメーションをやり直すためのおまじない
      slot.classList.add('bump');
    }
  }

  toggleInventory() {
    this.el.inventory.hidden = !this.el.inventory.hidden;
  }

  toggleHelp() {
    this.el.help.hidden = !this.el.help.hidden;
  }

  setGuide(text) {
    if (text === this.guideText) return;
    this.guideText = text;
    this.el.guide.textContent = text;
  }

  /** 画面下の「E 拾う」などの案内。内容が変わったときだけ書きかえる。 */
  setPrompts(list) {
    const key = list.map((p) => `${p.keyLabel || ''}|${p.text || p.hint}`).join('/');
    if (key === this.promptKey) return;
    this.promptKey = key;
    this.el.prompts.replaceChildren(
      ...list.map((p) => {
        const div = document.createElement('div');
        div.className = p.keyLabel ? 'prompt' : 'prompt hint';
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

  /** 虫の名札（標本ラベル風）。位置は毎フレーム、内容は変わったときだけ更新する。 */
  updateBugLabel(bug, x, y, visible) {
    let rec = this.labelEls.get(bug);
    if (!rec) {
      const el = document.createElement('div');
      el.className = 'tag';
      el.innerHTML = `<span class="tag-name"></span><span class="tag-sci"></span><span class="tag-state"></span>`;
      el.querySelector('.tag-name').textContent = bug.def.name;
      el.querySelector('.tag-sci').textContent = bug.def.sciName;
      this.el.labels.appendChild(el);
      rec = { el, key: '', shown: true };
      this.labelEls.set(bug, rec);
    }
    if (rec.shown !== visible) {
      rec.el.hidden = !visible;
      rec.shown = visible;
    }
    if (!visible) return;
    rec.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    const steps = bug.trustSteps;
    const key = bug.tamed ? 'tamed' : `${steps.done}/${steps.total}`;
    if (key !== rec.key) {
      rec.key = key;
      const state = rec.el.querySelector('.tag-state');
      rec.el.classList.toggle('tamed', bug.tamed);
      if (bug.tamed) {
        state.textContent = 'なかま';
      } else {
        state.replaceChildren(
          ...Array.from({ length: steps.total }, (_, i) => {
            const pip = document.createElement('i');
            if (i < steps.done) pip.className = 'on';
            return pip;
          })
        );
        state.setAttribute('aria-label', `信頼 ${steps.done}/${steps.total}`);
      }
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
