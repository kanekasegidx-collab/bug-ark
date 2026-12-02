// 設定・実績・画面写真・記録の書き出し／読み込み（遊びやすさの機能）
// 設定は、ゲームの記録とは別に、このブラウザへ保存する。

const SETTINGS_KEY = 'bugark.settings.v1';
const DEFAULTS = { text: 1, contrast: false, uiScale: 1, specialSide: 'right', dayLen: 1 };

/** 設定（文字の大きさ・見やすい配色・ボタンの大きさと位置・昼の長さ） */
export class Settings {
  constructor(app, env) {
    this.app = app;
    this.env = env;
    this.v = { ...DEFAULTS };
    try {
      const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        for (const k of Object.keys(DEFAULTS)) if (typeof raw[k] === typeof DEFAULTS[k]) this.v[k] = raw[k];
      }
    } catch {
      // 読めなければ、初期の設定で始める
    }
    this.apply();
  }

  set(key, value) {
    this.v[key] = value;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.v));
    } catch {
      // 保存できなくても、そのまま使える
    }
    this.apply();
  }

  apply() {
    const { app, v } = this;
    app.classList.toggle('ts-1', v.text > 1 && v.text < 1.3);
    app.classList.toggle('ts-2', v.text >= 1.3);
    app.classList.toggle('hc', v.contrast);
    app.classList.toggle('special-left', v.specialSide === 'left');
    app.style.setProperty('--uis', String(v.uiScale));
    if (this.env) this.env.lenScale = v.dayLen;
  }
}

/** 実績の一覧。check は、いまの状態から「達成したか」を返す */
const ACHIEVEMENTS = [
  { id: 'first', name: 'はじめての仲間', note: '虫を1匹、仲間にする', check: (g) => g.tamedCount >= 1 },
  { id: 'three', name: '仲間が3匹', note: '仲間を3匹にする', check: (g) => g.tamedCount >= 3 },
  { id: 'ten', name: '仲間が10匹', note: '仲間を10匹にする', check: (g) => g.tamedCount >= 10 },
  { id: 'ride', name: 'はじめての騎乗', note: '仲間の背中に乗る', check: (g) => g.state.everRode },
  { id: 'fly', name: '空の旅', note: '飛べる虫に乗って空を飛ぶ', check: (g) => g.state.everFlew },
  { id: 'south', name: '南の箱へ', note: '南の箱（南国の花だん）に着く', check: (g) => g.state.biomeSeen },
  { id: 'dex5', name: '図鑑 5種', note: '図鑑に5種類の虫を載せる', check: (g) => g.dex.seen.size >= 5 },
  { id: 'dexAll', name: '図鑑 すべて', note: '図鑑にすべての虫を載せる', check: (g) => g.dex.seen.size >= g.bugTypeCount },
  { id: 'tameAll', name: '虫博士', note: 'すべての種類の虫を仲間にする', check: (g) => g.dex.tamed.size >= g.bugTypeCount },
  { id: 'build1', name: 'はじめての建築', note: '建物の部品を1つ置く', check: (g) => g.builder.placed.length >= 1 },
  { id: 'build10', name: '小さな村', note: '建物の部品を10個置く', check: (g) => g.builder.placed.length >= 10 },
  { id: 'tool', name: '道具づくり', note: '道具を1つ作る', check: (g) => g.toolCount >= 1 },
  { id: 'lv5', name: 'ベテランの仲間', note: '仲間をレベル5にする', check: (g) => g.maxLevel >= 5 },
  { id: 'night', name: '夜のぼうけん', note: '夜に遊ぶ', check: (g) => g.env.isNight },
  { id: 'rain', name: '雨やどり', note: '雨の日に遊ぶ', check: (g) => g.env.raining },
  { id: 'places3', name: '散歩好き', note: '名所を3か所見つける', check: (g) => g.placeCount >= 3 },
  { id: 'placesAll', name: '地図づくり', note: 'すべての名所を見つける', check: (g) => g.placeTotal > 0 && g.placeCount >= g.placeTotal },
  { id: 'season', name: '季節をひとめぐり', note: '春・夏・秋・冬を、すべて経験する', check: (g) => g.seasons.size >= 4 },
  { id: 'fog', name: '霧の朝', note: '霧の中を歩く', check: (g) => g.env.foggy },
  { id: 'named', name: '名づけ親', note: '仲間に名前をつける', check: (g) => g.namedCount >= 1 },
];

export class Achievements {
  constructor() {
    this.done = new Set();
    this.places = new Set(); // 見つけた名所の名前
    this.seasons = new Set(); // 経験した季節（0〜3）
    this.events = []; // 新しく達成したもの（画面に知らせたら空にする）
    this.timer = 0;
  }

  update(dt, g) {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 1;
    for (const a of ACHIEVEMENTS) {
      if (this.done.has(a.id)) continue;
      let ok = false;
      try {
        ok = !!a.check(g);
      } catch {
        ok = false;
      }
      if (ok) {
        this.done.add(a.id);
        this.events.push(a);
      }
    }
  }

  toSave() {
    return { done: [...this.done], places: [...this.places], seasons: [...this.seasons] };
  }

  load(raw) {
    const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.done) ? raw.done : [];
    this.done = new Set(list.filter((id) => ACHIEVEMENTS.some((a) => a.id === id)));
    if (raw && !Array.isArray(raw)) {
      this.places = new Set((Array.isArray(raw.places) ? raw.places : []).filter((s) => typeof s === 'string').slice(0, 100));
      this.seasons = new Set((Array.isArray(raw.seasons) ? raw.seasons : []).filter((n) => [0, 1, 2, 3].includes(n)));
    }
  }

  html(placeTotal = 0) {
    const found = [...this.places];
    const head = `<li class="ach-places"><span class="ach-mark">⚑</span><span><strong>見つけた名所 ${found.length}${placeTotal ? ` / ${placeTotal}` : ''}</strong><span class="inv-desc">${found.join('、') || 'まだありません。歩きまわって探そう'}</span></span></li>`;
    return head + ACHIEVEMENTS.map((a) => {
      const ok = this.done.has(a.id);
      return `<li class="ach ${ok ? 'done' : ''}"><span class="ach-mark">${ok ? '★' : '☆'}</span><span><strong>${a.name}</strong><span class="inv-desc">${a.note}</span></span></li>`;
    }).join('');
  }

  get total() {
    return ACHIEVEMENTS.length;
  }
}

/** 画面写真を保存する。描いた直後の絵を、PNGにして保存（ダウンロード）する */
export function takeScreenshot(renderer, scene, camera) {
  renderer.render(scene, camera);
  return new Promise((resolve) => {
    renderer.domElement.toBlob((blob) => {
      if (!blob) return resolve(false);
      const a = document.createElement('a');
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      a.download = `mushi-ark-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
      a.href = URL.createObjectURL(blob);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      resolve(true);
    }, 'image/png');
  });
}

/** 記録を、ファイルとして書き出す */
export function downloadText(name, text) {
  const blob = new Blob([text], { type: 'application/json' });
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(blob);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** 設定の画面（歯車）を作る。操作は、わたされた関数に任せる */
export function buildSettingsPanel(hudEl, settings, actions) {
  const sec = document.createElement('section');
  sec.id = 'settings';
  sec.className = 'panel';
  sec.hidden = true;
  sec.setAttribute('aria-label', '設定');
  const choice = (key, label, opts) =>
    `<div class="set-row"><span class="set-k">${label}</span><span class="set-v">${opts
      .map((o) => `<button type="button" data-set="${key}" data-val='${JSON.stringify(o[0])}'>${o[1]}</button>`)
      .join('')}</span></div>`;
  sec.innerHTML = `
    <h2>設定</h2>
    ${choice('text', '文字の大きさ', [[1, 'ふつう'], [1.15, '大'], [1.3, '特大']])}
    ${choice('contrast', '見やすい配色', [[false, 'ふつう'], [true, 'くっきり']])}
    ${choice('uiScale', 'ボタンの大きさ', [[0.85, '小'], [1, 'ふつう'], [1.25, '大']])}
    ${choice('specialSide', '飛ぶボタンの位置', [['right', '右'], ['left', '左']])}
    ${choice('dayLen', '昼と夜の長さ', [[0.5, '短い'], [1, 'ふつう'], [2, '長い'], [4, 'とても長い']])}
    <div class="set-row"><span class="set-k">画面写真</span><span class="set-v"><button type="button" data-act="shot">写真を保存</button></span></div>
    <div class="set-row"><span class="set-k">記録</span><span class="set-v"><button type="button" data-act="export">書き出す</button><button type="button" data-act="import">読み込む</button></span></div>
    <input type="file" id="set-file" accept=".json,application/json" hidden>
    <p class="fine"><kbd>O</kbd> か、もう一度「設定」を押すと閉じます</p>`;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'panel-close';
  close.textContent = '✕ 閉じる';
  close.addEventListener('click', () => (sec.hidden = true));
  sec.prepend(close);
  hudEl.appendChild(sec);
  const file = sec.querySelector('#set-file');
  const mark = () => {
    for (const b of sec.querySelectorAll('button[data-set]')) {
      b.classList.toggle('on', JSON.stringify(settings.v[b.dataset.set]) === b.dataset.val);
    }
  };
  sec.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.set) {
      settings.set(b.dataset.set, JSON.parse(b.dataset.val));
      mark();
    } else if (b.dataset.act === 'import') file.click();
    else if (b.dataset.act && actions[b.dataset.act]) actions[b.dataset.act]();
  });
  file.addEventListener('change', async () => {
    const f = file.files && file.files[0];
    file.value = '';
    if (f) actions.importText(await f.text());
  });
  mark();
  return sec;
}
