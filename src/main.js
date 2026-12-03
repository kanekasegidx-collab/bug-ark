// ゲーム全体の組み立てと、毎フレームの進行
import * as THREE from 'three';
import { Input } from './input.js';
import { createWorld, WORLD, BIOME, inBiome, stageAt } from './world.js';
import { Stages, STAGE_NAMES } from './stages.js';
import { Player } from './player.js';
import { CameraRig } from './camera.js';
import { Pickups, ITEMS, ITEM_ORDER, RECIPES } from './items.js';
import { Tools, TOOLS, TOOL_ORDER, PUNCH } from './tools.js';
import { Harvest } from './harvest.js';
import { Builder, PIECES, PIECE_ORDER } from './build.js';
import { readSave, writeSave, clearSave } from './save.js';
import { sanitizeGrowth } from './growth.js';
import { setupInstall } from './pwa.js';
import { Dex } from './dex.js';
import { Environment } from './env.js';
import { Inventory } from './inventory.js';
import { Bugs } from './bugs/index.js';
import { BUG_TYPES } from './bugs/bugTypes.js';
import { getTamingMethod } from './taming/index.js';
import { ATTACKS } from './attacks.js';
import { Hud } from './hud.js';
import { Sfx } from './audio.js';
import { Settings, Achievements, buildSettingsPanel, takeScreenshot, downloadText } from './extras.js';
import { Coop } from './net/coop.js';
import { bindCoopUi } from './net/coopUi.js';

const PICKUP_RANGE = 2.3;
const BUG_REACH = 2.85; // 虫に何かできる距離（体の表面から測る）
const FULL_LABEL_RANGE = 16; // これより遠い仲間は、小さな目印で表示する
const WILD_PIN_RANGE = 45; // この距離までの野生の虫には、目印を出す

function boot() {
  const app = document.getElementById('app');
  const canvas = document.getElementById('view');
  const hud = new Hud();

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    hud.showOverlay('start', 'このブラウザでは3D表示（WebGL）が使えないため、ゲームを表示できません。');
    hud.el.startBtn.hidden = true;
    return;
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 900);
  const world = createWorld(scene);
  const env = new Environment(scene, world); // 昼と夜、天気
  const input = new Input(canvas);
  const player = new Player(scene, world);
  const rig = new CameraRig(camera);
  const pickups = new Pickups(scene, world);
  const inventory = new Inventory();
  const bugs = new Bugs(scene, world);
  const harvest = new Harvest(scene, world);
  const tools = new Tools(scene, world, pickups, harvest);
  const builder = new Builder(scene, world);
  const sfx = new Sfx();

  const state = {
    running: false,
    started: false,
    time: 0, // ゲーム内の経過時間（一時停止中は進まない）
    visualTime: 0, // 草のゆれなど、見た目だけの時間（常に進む）
    everRode: false,
    everFlew: false,
    markers: true, // 遠くの虫の目印を出すか
    hintedStartle: false,
    hintedDrag: false,
    hintedAngry: false,
    hintedCling: false,
    hintedFelled: false,
    hintedAggro: false,
    hintedFled: false,
    shownEquipped: null,
    saveTimer: 0, // 次の自動保存までの時間
    lastDepleted: -99, // 木の枝がなくなったと知らせた時刻
    noSave: false, // 記録を消した直後など、保存してはいけないとき
    loaded: false, // 前回の記録から始めたか
  };
  const ctx = { player, world, inventory, bugs, pickups, env, time: 0 };
  const dex = new Dex(); // 虫の図鑑
  const settings = new Settings(app, env); // 設定（文字の大きさなど）
  const ach = new Achievements(); // 実績
  const stages = new Stages(scene, world, player, rig); // 箱（ステージ）の行き来：土管
  stages.allies = bugs.list;
  // 通信プレイ（2人）。つながっていない間は、何もしない
  const coop = new Coop({ scene, world, player, bugs, pickups, harvest, builder, tools, inventory, env, ctx, hud, stages, rig, state, sfx });
  bindCoopUi(coop, hud);

  // ---- 記録の保存と読みこみ（持ち物・仲間・建てた物・小人の場所）----
  function collectSave() {
    const at = player.mount ? player.mount.pos : player.pos;
    const round = (n) => Math.round(n * 100) / 100;
    return {
      v: 1,
      player: { x: round(at.x), z: round(at.z), hp: Math.round(player.hp) },
      items: Object.fromEntries(ITEM_ORDER.map((id) => [id, inventory.count(id)])),
      bugs: bugs.list.map((b) => ({ id: b.typeId, tamed: b.tamed, trust: b.tamed ? 1 : round(b.trust), g: b.tamed ? b.growth : undefined, x: round(b.pos.x), z: round(b.pos.z), order: b.order, n: b.nick || undefined })),
      built: builder.placed.map((it) => ({ id: it.id, x: round(it.x), z: round(it.z), yaw: round(it.yaw) })),
      flags: { everRode: state.everRode, everFlew: state.everFlew, biomeSeen: !!state.biomeSeen },
      dex: dex.toSave(),
      ach: ach.toSave(),
      clock: Math.round(env.clock * 100) / 100,
      day: env.dayCount,
    };
  }
  function save() {
    if (!state.started || state.noSave) return false;
    state.saveTimer = 20;
    return writeSave(collectSave());
  }
  /** 記録を元にもどす。記録がこわれていても止まらないよう、値は1つずつ確かめながら使う */
  function applySave(data) {
    if (!data || data.v !== 1) return false;
    const inMap = (x, z) => {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
      const st = stageAt(x);
      return Math.hypot(x - st.cx, z - st.cz) < st.R;
    };
    try {
      for (const id of ITEM_ORDER) {
        const n = Math.min(999, Math.floor(Number(data.items && data.items[id]) || 0));
        if (n > 0) inventory.add(id, n);
      }
      (Array.isArray(data.bugs) ? data.bugs : []).forEach((rec, i) => {
        const b = bugs.list[i];
        if (!b || !rec || rec.id !== b.typeId) return;
        if (rec.tamed === true) {
          b.tamed = true;
          b.trust = 1;
          b.order = rec.order === 'stay' ? 'stay' : 'follow';
          b.growth = sanitizeGrowth(rec.g); // レベル・ポイント・割り振り
          if (typeof rec.n === 'string') b.nick = rec.n.slice(0, 12);
          b.hp = b.maxHp;
          if (inMap(rec.x, rec.z)) {
            b.pos.x = b.home.x = rec.x;
            b.pos.z = b.home.z = rec.z;
            b.pos.y = world.heightAt(rec.x, rec.z);
            b.model.group.position.copy(b.pos);
          }
        } else if (Number.isFinite(rec.trust)) {
          b.trust = Math.min(0.95, Math.max(0, rec.trust));
        }
      });
      for (const r of Array.isArray(data.built) ? data.built : []) {
        if (r && PIECES[r.id] && inMap(r.x, r.z)) builder.add(r.id, r.x, r.z, Number.isFinite(r.yaw) ? r.yaw : 0);
      }
      if (data.player && inMap(data.player.x, data.player.z)) {
        player.pos.set(data.player.x, 0, data.player.z);
        world.resolve(player.pos, 0.3);
        player.pos.y = world.heightAt(player.pos.x, player.pos.z);
        if (Number.isFinite(data.player.hp)) player.hp = Math.min(player.maxHp, Math.max(10, data.player.hp));
      }
      dex.load(data.dex);
      ach.load(data.ach);
      state.everRode = !!(data.flags && data.flags.everRode);
      state.everFlew = !!(data.flags && data.flags.everFlew);
      state.biomeSeen = !!(data.flags && data.flags.biomeSeen);
      if (Number.isFinite(data.clock) && data.clock >= 0 && data.clock < 24) env.clock = data.clock;
      if (Number.isInteger(data.day) && data.day >= 0) env.dayCount = Math.min(data.day, 100000);
      return true;
    } catch {
      return false;
    }
  }
  state.loaded = applySave(readSave());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save();
  });
  window.addEventListener('pagehide', save);

  // 記録を消して最初から：まちがえて押しても消えないよう、2回押して実行する
  let resetArmed = 0;
  hud.el.resetBtn.addEventListener('click', () => {
    if (performance.now() - resetArmed < 5000) {
      state.noSave = true;
      clearSave();
      location.reload();
      return;
    }
    resetArmed = performance.now();
    hud.el.resetBtn.textContent = 'もう一度押すと、記録を消して最初からになります';
    setTimeout(() => (hud.el.resetBtn.textContent = '記録を消して、最初からやり直す'), 5000);
  });

  inventory.onChange((id) => hud.renderItems(inventory, id, tools.equipped));
  hud.renderBuild(builder, inventory);
  hud.renderItems(inventory);
  hud.bindSensitivity(input);

  // 画面の案内・ボタンを押したときも、キーを押したのと同じに扱う（タッチ操作のため）
  hud.onKey = (code) => input.press(code);
  hud.bindButtons(input);
  hud.placeTotal = world.places.length;
  // 設定の画面：画面写真・記録の書き出し／読み込み
  buildSettingsPanel(document.getElementById('hud'), settings, {
    shot: async () => hud.toast((await takeScreenshot(renderer, scene, camera)) ? '画面写真を保存した' : '写真を保存できなかった'),
    export: () => {
      save();
      downloadText('mushi-ark-save.json', JSON.stringify(collectSave()));
      hud.toast('記録をファイルに書き出した');
    },
    importText: (text) => {
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
      if (!data || data.v !== 1 || !Array.isArray(data.bugs)) return hud.toast('記録のファイルとして読めない', 'bad');
      if (!writeSave(data)) return hud.toast('記録を保存できなかった', 'bad');
      state.noSave = true; // 読み込んだ記録を、いまの状態で上書きしない
      hud.toast('記録を読み込んだ。ページを開き直します', 'good');
      setTimeout(() => location.reload(), 900);
    },
  });
  hud.onRename = (index) => {
    const b = bugs.list[index];
    if (!b || !b.tamed) return;
    const name = window.prompt(`${b.def.name}の名前（12文字まで。空にすると元にもどる）`, b.nick || '');
    if (name === null) return;
    b.nick = name.trim().slice(0, 12) || undefined;
    hud.growthDirty = true;
    save();
  };
  setupInstall();
  hud.onSpend = (index, stat) => {
    const b = bugs.list[index];
    if (b && b.spendPoint(stat)) sfx.play('eat');
    hud.growthDirty = true;
  };
  input.onTouchMode = () => hud.enableTouch();
  // 長押し：足もとに拾える物があれば回収（Eキーと同じ）。メニューは、左上のボタンを押したときだけ開く
  input.onLongPress = () => {
    if (state.running && pickups.nearest(player.pos, PICKUP_RANGE)) input.press('KeyE');
  };
  hud.el.pauseBtn.addEventListener('click', () => {
    if (state.running) pause();
  });
  let lastPhase = env.phaseName;
  let lastWeather = env.weatherName;

  function changeSensitivity(delta) {
    const v = input.setSensitivity(input.sensitivity + delta);
    hud.showSensitivity(v);
    hud.toast(`視点の感度：${v.toFixed(1)}`);
  }

  function craft(index) {
    const recipe = RECIPES[index];
    if (!recipe || !state.running) return;
    if (inventory.craft(recipe)) {
      sfx.play('craft');
      hud.toast(`${ITEMS[recipe.id].name}を作った（${TOOLS[recipe.id].keyLabel}キーで手に持てる）`, 'good');
    } else {
      hud.toast('材料が足りない');
    }
  }
  hud.onCraft = craft;

  // ---- 画質の自動調整（重い端末では、影や解像度を段階的に下げる）----
  const autoQuality = !new URLSearchParams(location.search).has('noauto');
  const quality = { level: 0, frames: 0, elapsed: 0, warmup: 4 };
  function resize() {
    const w = app.clientWidth || window.innerWidth;
    const h = app.clientHeight || window.innerHeight;
    renderer.setPixelRatio(quality.level >= 1 ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  }
  function applyQuality(level) {
    quality.level = level;
    world.setGrassShadows(level < 2);
    const k = [1, 0.85, 0.7, 0.55][Math.min(3, level)]; // 重い端末では、描く距離をちぢめる
    world.setDrawScale(k);
    env.setFogScale(k);
    world.sun.castShadow = level < 3;
    bugs.glow.visible = level < 2; // 重い端末では、ホタルの明かりを省く
    resize();
  }
  function measureQuality(dt) {
    if (!autoQuality || quality.level >= 3) return;
    if (quality.warmup > 0) {
      quality.warmup -= dt;
      return;
    }
    quality.frames++;
    quality.elapsed += dt;
    if (quality.elapsed >= 3) {
      if (quality.frames / quality.elapsed < 27) applyQuality(quality.level + 1);
      quality.frames = 0;
      quality.elapsed = 0;
    }
  }
  new ResizeObserver(resize).observe(app);
  resize();

  // ---- はじめる／一時停止 ----
  function run() {
    state.running = true;
    state.started = true;
    hud.hideOverlay();
  }
  function pause() {
    save();
    state.running = false;
    input.keys.clear();
    hud.showOverlay('pause');
  }
  async function begin() {
    sfx.init();
    const locked = await input.requestLock();
    if (locked) {
      run();
    } else if (!input.lockEverWorked) {
      // マウスを固定できない環境では、ドラッグで視点を回す方式に切りかえる
      input.dragMode = true;
      run();
      if (!state.hintedDrag) {
        state.hintedDrag = true;
        hud.toast(input.isTouch ? '左で移動（端まで倒すと走る）、右をなぞって視点。タップ＝使う・2回タップ＝ジャンプ・長押し＝拾う、左上の☰＝メニュー' : 'マウスをドラッグすると、視点を回せます');
      }
    } else {
      hud.showOverlay('pause', 'もう一度ボタンを押してください');
    }
  }
  hud.el.startBtn.addEventListener('click', begin);
  input.onUnlock = () => {
    if (state.running) pause();
  };
  hud.showOverlay('start', state.loaded ? '前回のつづきから始まります（持ち物・仲間・建てた物）' : '');

  // ---- 進行のヒント ----
  function guideText(nearWild) {
    if (builder.active) return '好きな場所に置ける。光るつなぎ目に近づくと吸いついて連結する。Qキーか左クリックで置く（Bキーで終わる）';
    const tamedAny = bugs.list.some((b) => b.tamed);
    if (!tamedAny) {
      const berries = inventory.count('berry');
      const inProgress = bugs.list.some((b) => b.trust > 0);
      if (berries === 0) return inProgress ? '木の実がなくなった。もう一度集めよう' : '光っている赤い木の実を探して、Eキーで拾おう';
      if (nearWild && nearWild.def.taming.method === 'feed') {
        const s = nearWild.trustSteps;
        return `Fキーで木の実をあげよう（仲間になるまで あと${s.total - s.done}回）`;
      }
      return 'ダンゴムシを探して、歩いてそっと近づこう（走ると丸くなる）';
    }
    if (!state.everRode) return '仲間の虫に近づいて、Rキーで背中に乗ろう';
    // ここから先は、気絶させて仲間にする虫（カブトムシ）への案内
    const tough = bugs.list.filter((b) => b.def.taming.method === 'knockout');
    if (tough.length && !tough.some((b) => b.tamed)) {
      const name = tough[0].def.name;
      const asleep = tough.find((b) => b.isAsleep);
      if (asleep) {
        const s = asleep.trustSteps;
        return `眠っているうちに、Fキーで木の実をあげよう（あと${s.total - s.done}回）`;
      }
      if (!TOOL_ORDER.some((id) => inventory.count(id) > 0)) return `次は${name}。石を拾うか、Cキーで道具を作ろう`;
      if (!tools.equipped) return '1・2・3キーで、道具を手に持とう（石・棒・胞子袋）';
      return `大きな木の根元にいる${name}を、道具で気絶させよう（Qキーか左クリック）`;
    }
    if (tough.some((b) => b.tamed) && !state.everFlew) return 'カブトムシに乗って、Spaceキーを押しつづけると空を飛べる';
    return '自由に探検しよう。Bキーで建築、Cキーで道具作り。石には、押しつづけるとよじ登れる。野生の虫の気性は、虫ごとにちがう';
  }

  // ---- 虫の名札と目印を、画面上の位置に合わせる ----
  // 近くの虫には標本ラベル風の名札、遠くの虫には小さな目印を出す。
  // 仲間は、画面の外にいても、画面のふちに方向つきの目印が出る。
  const v = new THREE.Vector3();
  const view = { mode: 'hidden', x: 0, y: 0, dist: 0, angle: null };
  let labelFrame = 0;
  let labelAllowed = new Set();
  const LABEL_MAX = 3;
  function updateLabels() {
    const w = app.clientWidth;
    const h = app.clientHeight;
    const halfW = Math.max(60, w / 2 - 70);
    const halfH = Math.max(60, h / 2 - 125);
    labelFrame++;
    let labelIdx = 0;
    // 名札を出すのは、近い3匹まで（前のコマで出したかった虫のうち、近い3匹）
    const allowed = labelAllowed;
    const wanted = [];
    for (const b of bugs.list) {
      labelIdx++;
      v.set(b.pos.x, b.pos.y + b.def.labelHeight + b.curl * 0.3, b.pos.z);
      const dPlayer = Math.hypot(b.pos.x - player.pos.x, b.pos.z - player.pos.z);
      v.applyMatrix4(camera.matrixWorldInverse);
      const behind = v.z > -0.2;
      v.applyMatrix4(camera.projectionMatrix);
      const onScreen = !behind && Math.abs(v.x) < 1.02 && Math.abs(v.y) < 1.02;
      let sx = (v.x * 0.5 + 0.5) * w;
      let sy = (-v.y * 0.5 + 0.5) * h;
      b.screenX = sx;
      b.screenY = sy;

      view.mode = 'hidden';
      view.angle = null;
      view.dist = dPlayer;
      if (b === player.mount) {
        // 乗っている虫には何も出さない
      } else if (b.tamed) {
        if (onScreen && dPlayer < FULL_LABEL_RANGE) view.mode = 'full';
        else if (state.markers) view.mode = 'pin';
        else if (onScreen && dPlayer < 40) view.mode = 'full';
      } else if (b.dead) {
        // 倒された敵には何も出さない
      } else {
        const noticed = b.trust > 0 || b.stun > 0 || b.isAsleep || b.trapTimer > 0 || b.isEnemy || b.hp < b.baseHp;
        if (onScreen && dPlayer < (noticed ? 26 : 9)) view.mode = 'full';
        else if (state.markers && onScreen && dPlayer < WILD_PIN_RANGE) view.mode = 'pin';
      }
      if (view.mode !== 'hidden') {
        wanted.push({ b, d: dPlayer });
        if (allowed.size && !allowed.has(b)) view.mode = 'hidden';
      }
      if (view.mode === 'pin') {
        // 画面の中央から見た方向を保ったまま、画面のふちの内側におさめる
        let ox = sx - w / 2;
        let oy = sy - h / 2;
        if (behind) {
          ox = -ox;
          oy = -oy;
        }
        const len = Math.hypot(ox, oy) || 1;
        const fit = Math.min(halfW / Math.max(1e-3, Math.abs(ox)), halfH / Math.max(1e-3, Math.abs(oy)));
        if (!onScreen) {
          ox *= fit;
          oy *= fit;
          view.angle = Math.atan2(oy / len, ox / len);
        }
        sx = w / 2 + ox;
        sy = h / 2 + oy;
      }
      view.x = sx;
      view.y = sy;
      // 名札の更新は重いので、見えない物は何もせず、見えている物も数コマに1回にする（モードが変わったときはすぐ）
      const prev = b.labelMode || 'hidden';
      b.labelMode = view.mode;
      if (view.mode === 'hidden' && prev === 'hidden') continue;
      if (view.mode === prev && (labelFrame + labelIdx) % (view.mode === 'pin' ? 4 : 2) !== 0) continue;
      hud.updateBugLabel(b, view);
    }

    wanted.sort((p, q) => p.d - q.d);
    labelAllowed = new Set(wanted.slice(0, LABEL_MAX).map((r) => r.b));

    // 目印の旗と、場所の名前：どこにいても、場所と距離が分かるように出す
    const here = stageAt(player.pos.x).id;
    const nearPlaces = world.places.filter((pl) => pl.stage === here);
    for (const pl of nearPlaces) pl.dist = Math.hypot(pl.x - player.pos.x, pl.z - player.pos.z);
    nearPlaces.sort((a, b) => a.dist - b.dist);
    const shownPlaces = new Set(nearPlaces.slice(0, 5));
    const pins = builder.placed.filter((it) => it.def.marker); // 赤い目印は、自分で建てた旗だけ（名所は、近づくと実績に記録される）
    for (const it of pins) {
      const isPlace = it.label !== undefined;
      v.set(it.x, isPlace ? world.heightAt(it.x, it.z) + it.h : it.y + 3.6, it.z);
      view.dist = Math.hypot(it.x - player.pos.x, it.z - player.pos.z);
      v.applyMatrix4(camera.matrixWorldInverse);
      const behind = v.z > -0.2;
      v.applyMatrix4(camera.projectionMatrix);
      const onScreen = !behind && Math.abs(v.x) < 1.02 && Math.abs(v.y) < 1.02;
      let ox = (v.x * 0.5) * w;
      let oy = (-v.y * 0.5) * h;
      view.mode = state.markers && view.dist > 6 && (!isPlace || shownPlaces.has(it)) ? 'pin' : 'hidden';
      view.angle = null;
      if (!onScreen) {
        if (behind) {
          ox = -ox;
          oy = -oy;
        }
        const len = Math.hypot(ox, oy) || 1;
        const fit = Math.min(halfW / Math.max(1e-3, Math.abs(ox)), halfH / Math.max(1e-3, Math.abs(oy)));
        ox *= fit;
        oy *= fit;
        view.angle = Math.atan2(oy / len, ox / len);
      }
      view.x = w / 2 + ox;
      view.y = h / 2 + oy;
      hud.updateFlag(it, view);
    }
  }

  // ---- 1フレームぶんのゲーム進行 ----
  function step(dt) {
    ctx.time = state.time;
    if (input.wasPressed('KeyI')) hud.toggleInventory();
    if (input.wasPressed('KeyC')) hud.toggleCraft();
    if (input.wasPressed('KeyL')) hud.toggleGrowth(bugs.list);
    if (input.wasPressed('KeyJ')) hud.toggleDex(dex);
    if (input.wasPressed('KeyK')) hud.toggleAch(ach);
    if (input.wasPressed('KeyO')) hud.toggleSettings();
    if (input.wasPressed('KeyN')) {
      sfx.muted = !sfx.muted;
      hud.toast(sfx.muted ? '音を切った' : '音を入れた');
    }
    dex.update(bugs.list, player);
    for (const ev of dex.events) {
      if (ev.kind === 'seen') hud.toast(`図鑑に「${BUG_TYPES[ev.id].name}」が載った（Jキーか「虫の図鑑」で見られる）`);
    }
    dex.events.length = 0;
    ach.update(dt, {
      tamedCount: bugs.list.filter((b) => b.tamed).length,
      namedCount: bugs.list.filter((b) => b.tamed && b.nick).length,
      maxLevel: bugs.list.reduce((m, b) => (b.tamed ? Math.max(m, b.growth.level) : m), 0),
      toolCount: TOOL_ORDER.reduce((n, id) => n + inventory.count(id), 0),
      bugTypeCount: Object.keys(BUG_TYPES).length,
      placeCount: ach.places.size,
      placeTotal: world.places.length,
      seasons: ach.seasons,
      state, dex, builder, env,
    });
    ach.seasons.add(env.seasonIndex);
    for (const pl of world.places) {
      if (!ach.places.has(pl.label) && stageAt(player.pos.x).id === pl.stage && Math.hypot(pl.x - player.pos.x, pl.z - player.pos.z) < 14) {
        ach.places.add(pl.label);
        hud.toast(`名所「${pl.label}」を見つけた（${ach.places.size}/${world.places.length}）`, 'good');
      }
    }
    for (const a of ach.events) {
      hud.toast(`実績「${a.name}」を達成！（Kキーか「実績」で見られる）`, 'good');
      sfx.play('tame');
    }
    ach.events.length = 0;
    if (input.wasPressed('KeyH')) hud.toggleHelp();
    if (input.wasPressed('KeyM')) {
      state.markers = !state.markers;
      hud.toast(state.markers ? '虫の目印を出す' : '虫の目印を消す');
    }
    if (input.wasPressed('Comma')) changeSensitivity(-0.1);
    if (input.wasPressed('Period')) changeSensitivity(0.1);
    if (input.dragMode && input.wasPressed('Escape')) {
      pause();
      return;
    }

    // Bキー：建築をはじめる／終わる（虫に乗っている間は使えない）
    if (input.wasPressed('KeyB')) {
      if (player.isMounted) hud.toast('虫から降りると、建てられる');
      else {
        builder.setActive(!builder.active);
        if (builder.active) hud.closeCraft();
      }
    }
    if (builder.active && player.isMounted) builder.setActive(false);

    // 数字キー：道具作りの画面が開いていれば「作る」、建築中なら「建てる物を選ぶ」、それ以外は「道具を手に持つ」
    const act = input.wasPressed('KeyQ') || input.wasPressed('Mouse0');
    if (hud.craftOpen) {
      RECIPES.forEach((_, i) => {
        if (input.wasPressed(`Digit${i + 1}`)) craft(i);
      });
    } else if (builder.active) {
      PIECE_ORDER.forEach((_, i) => {
        if (input.wasPressed(`Digit${i + 1}`)) builder.select(i);
      });
    } else {
      for (const id of TOOL_ORDER) if (input.wasPressed(TOOLS[id].key)) tools.select(id, inventory);
    }
    // Xキー：木の実を食べて、体力を回復する
    if (!builder.active && input.wasPressed('KeyX')) {
      if (player.hp >= player.maxHp) hud.toast('体力は満タン');
      else if (inventory.remove('berry', 1)) {
        player.heal(30);
        sfx.play('eat');
        hud.toast('木の実を食べた（体力が回復）', 'good');
      } else hud.toast('木の実を持っていない');
    }
    // ホイール：道具を持ちかえる（建築中は、建てる物を選ぶ）
    if (input.wheel && !hud.craftOpen && !player.isMounted) {
      const dir = Math.sign(input.wheel);
      if (builder.active) builder.select((builder.index + dir + PIECE_ORDER.length) % PIECE_ORDER.length);
      else tools.cycle(dir, inventory);
    }
    if (builder.active) {
      if (input.wasPressed('KeyZ')) builder.rotate(1);
      if (input.wasPressed('KeyX')) builder.rotate(-1);
      if (act) {
        if (coop.isGuest) coop.guestBuild();
        else builder.place(ctx);
      }
    } else if (act) {
      if (coop.isGuest) coop.guestUse(rig.yaw);
      else tools.use(ctx, rig.yaw);
    }

    player.update(dt, input, rig.yaw, bugs.list);
    bugs.update(dt, ctx);
    pickups.update(dt, state.time, player.pos, world.drawScale);
    tools.update(dt, ctx);
    harvest.update(dt * (env.raining ? 3 : 1)); // 雨の間は、キノコが早く生える
    builder.update(ctx, rig.yaw);

    // 小人がダメージを受けた・たおれた
    for (const ev of player.events) {
      if (ev === 'hurt') {
        hud.flashHurt();
        sfx.play('ram');
      } else if (ev === 'guarded') {
        sfx.play('hit');
      } else if (ev === 'climb') {
        sfx.play('ride');
        if (!state.hintedClimb) {
          state.hintedClimb = true;
          hud.toast('よじ登っている。上に乗れる（降りるときは、ふちから歩き出す）');
        }
      } else if (ev === 'tooHigh') {
        hud.toast('高すぎて登れない。飛べる虫に乗れば、上まで行ける');
      } else if (ev === 'down') {
        // たおれたら、寝床（なければ最初の場所）で目をさます。持ち物や仲間はそのまま
        const bed = [...builder.placed].reverse().find((it) => it.id === 'bed');
        player.reviveAt(bed ? bed.x + 1.3 : 0, bed ? bed.z : 0);
        coop.noteDown();
        for (const b of bugs.list) if (b.isEnemy && b.state === 'chase') b.state = 'return';
        rig.focus.copy(player.pos);
        sfx.play('ko');
        hud.toast(bed ? 'たおれてしまった… 寝床で目をさました' : 'たおれてしまった… 最初の場所で目をさました（寝床を建てると、そこで目をさます）');
      }
    }
    player.events.length = 0;
    hud.setHp(player.hp, player.maxHp);

    for (const ev of builder.events) {
      if (ev.type === 'placed') {
        sfx.play('craft');
        hud.toast(`${ev.item.def.name}を置いた`, 'good');
        save();
      } else if (ev.type === 'removed') {
        save();
        sfx.play('off');
        hud.removeFlag(ev.item);
        hud.toast(`${ev.item.def.name}をこわした（材料がもどった）`);
      } else if (ev.type === 'blocked') {
        hud.toast(ev.reason);
      }
    }
    builder.events.length = 0;
    hud.renderBuild(builder, inventory);

    for (const ev of harvest.events) {
      if (ev.type === 'thud') sfx.play('hit');
      else if (ev.type === 'depleted') {
        if (state.time - state.lastDepleted > 4) {
          state.lastDepleted = state.time;
          hud.toast('この木には、もう取れる枝がない。しばらくすると、また落ちてくる');
        }
      }
      else if (ev.type === 'gain') sfx.play('pickup');
      else if (ev.type === 'felled') {
        sfx.play('ko');
        if (!state.hintedFelled) {
          state.hintedFelled = true;
          hud.toast('キノコが倒れた。しばらくすると、また生えてくる');
        }
      }
    }
    harvest.events.length = 0;

    for (const ev of tools.events) {
      if (ev.type === 'empty') {
        hud.toast(ITEMS[ev.id].crafted ? `${ITEMS[ev.id].name}を持っていない（Cキーで作れる）` : `${ITEMS[ev.id].name}を持っていない`);
      } else if (ev.type === 'throw' || ev.type === 'swing' || ev.type === 'hit' || ev.type === 'puff' || ev.type === 'ram') {
        sfx.play(ev.type);
      } else if (ev.type === 'horn') {
        sfx.play('swing');
      } else if (ev.type === 'cycled') {
        hud.toast(ev.id ? `${ITEMS[ev.id].name}を持った` : '素手にした');
      } else if (ev.type === 'placed') {
        sfx.play('order');
        hud.toast(`${ITEMS[ev.id].name}をしかけた。はなれて待とう（Eキーで拾い直せる）`);
      } else if (ev.type === 'blocked') {
        hud.toast('ここには、しかけられない');
      }
    }
    tools.events.length = 0;
    const held = player.isMounted ? null : tools.equipped;
    if (held !== state.shownEquipped) {
      state.shownEquipped = held;
      player.setHeld(held);
      hud.renderItems(inventory, null, tools.equipped);
    }

    bugs.list.forEach((b, bi) => {
      coop.relayBugEvents(bi, b.events);
      for (const ev of b.events) {
        if (ev === 'startled') {
          sfx.play('startle');
          if (!state.hintedStartle) {
            state.hintedStartle = true;
            hud.toast('びっくりして丸くなった。歩いてそっと近づこう');
          }
        } else if (ev === 'tamed') {
          sfx.play('tame');
          hud.toast(`${b.def.name}が仲間になった！`, 'good');
          hud.heart(b.screenX || 0, (b.screenY || 0) - 20);
          save();
        } else if (ev === 'gift') {
          if (coop.isGuest ? b.owner !== 'guest' : b.owner === 'guest') continue; // 贈り物は、仲間にした本人にだけ届く
          // 仲間のハキリアリが、葉っぱを運んできてくれた
          const item = b.def.gathers.item;
          inventory.add(item, 1);
          sfx.play('pickup');
          hud.toast(`${b.def.name}が、${ITEMS[item].name}を運んできてくれた`, 'good');
        } else if (ev === 'aggro') {
          if (!state.hintedAggro) {
            state.hintedAggro = true;
            hud.toast(`${b.def.name}に見つかった！ 倒すか、走って逃げよう（気絶させれば、仲間にもできる）`);
          }
        } else if (ev === 'defeated') {
          sfx.play('ko');
          hud.toast(`${b.def.name}を倒した`, 'good');
          // 近くにいる仲間にも、経験値がわけられる（とどめを刺した虫は、倒したときにもらい済み）
          if (coop.isGuest) continue; // 倒した後の処理（経験値・落とし物）は、ホストがやる
          for (const a of bugs.list) {
            if (a.tamed && !a.dead && a !== b.killedBy && Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) < 45) a.gainExp(b.def.hp * 0.3);
          }
          b.killedBy = null;
          const drop = b.def.drop;
          if (drop && world.isFree(b.pos.x, b.pos.z, 0.3)) pickups.drop(drop, b.pos.x, b.pos.z);
        } else if (ev === 'trapped') {
          sfx.play('tame');
          hud.toast(`${b.def.name}が罠にかかった！ 近づいて${ITEMS[b.def.taming.food].name}をあげよう`, 'good');
        } else if (ev === 'escaped') {
          hud.toast(`${b.def.name}が罠をこわして逃げた`);
        } else if (ev === 'fled') {
          if (!state.hintedFled) {
            state.hintedFled = true;
            hud.toast(b.def.taming.method === 'trap' ? `${b.def.name}は、近づくと逃げてしまう。草の罠（Cキーで作る）を使おう` : `${b.def.name}が逃げた。走らずに近づいて、じっと待とう`);
          }
        } else if (ev === 'allyHit') {
          sfx.play('hit');
        } else if (ev === 'allyHurt') {
          sfx.play('hit');
        } else if (ev === 'levelUp') {
          sfx.play('tame');
          hud.toast(`${b.def.name}がレベル${b.growth.level}になった！（ポイント ${b.growth.points}。Lキーか「仲間の成長」で割り振れる）`, 'good');
          hud.growthDirty = true;
        } else if (ev === 'fainted') {
          sfx.play('ko');
          hud.toast(`${b.def.name}がひんしで動けなくなった（しばらくすると立ち上がる）`);
          if (b.mounted) player.dismount();
        } else if (ev === 'revived') {
          hud.toast(`${b.def.name}が立ち上がった`, 'good');
        } else if (ev === 'leap') {
          sfx.play('throw');
        } else if (ev === 'angry') {
          if (!state.hintedAngry) {
            state.hintedAngry = true;
            hud.toast(`${b.def.name}が怒った！ ぶつかると、はじき飛ばされる`);
          }
        } else if (ev === 'rammed') {
          sfx.play('ram');
          hud.toast('はじき飛ばされた！');
        } else if (ev === 'knockedOut') {
          sfx.play('ko');
          hud.toast(`${b.def.name}が気絶した。眠っているうちに${ITEMS[b.def.taming.food].name}をあげよう`, 'good');
        } else if (ev === 'sleepRefreshed') {
          sfx.play('puff');
          hud.toast(`${b.def.name}の眠りがふかくなった（気絶している時間が元にもどった）`, 'good');
        } else if (ev === 'woke') {
          hud.toast(`${b.def.name}が目をさました`);
        } else if (ev === 'cling') {
          // 幹を外から見る向きに、カメラをゆっくり合わせる
          rig.easeYawTo(Math.atan2(b.clingN.x, b.clingN.z));
          sfx.play('ride');
          if (!state.hintedCling) {
            state.hintedCling = true;
            hud.toast('木につかまった。W・Sで上下、A・Dで横に歩ける');
          }
        }
      }
      b.events.length = 0;
    });

    // 号令：正面にいる敵（いなければ、いちばん近い敵）に、ついてきている仲間を向かわせる
    const fighters = bugs.list.filter((b) => b.tamed && !b.mounted && b.def.combat && b.order !== 'stay');
    let nearFoe = null;
    {
      const fx = -Math.sin(rig.yaw);
      const fz = -Math.cos(rig.yaw);
      let best = 26;
      for (const b of bugs.list) {
        if (!b.isEnemy || b.alt > 3 || b.isAsleep) continue;
        const dx = b.pos.x - player.pos.x;
        const dz = b.pos.z - player.pos.z;
        const d = Math.hypot(dx, dz);
        const score = d - ((dx * fx + dz * fz) / (d || 1)) * 8; // 正面にいる敵を優先する
        if (d < 26 && score < best) {
          best = score;
          nearFoe = b;
        }
      }
    }
    if (input.wasPressed('KeyY')) {
      if (coop.isGuest) hud.toast('号令は、いまはホストだけが使えます');
      else if (!fighters.length) hud.toast('戦える仲間が、そばにいない');
      else if (!nearFoe) hud.toast('近くに敵がいない');
      else {
        for (const b of fighters) b.foe = nearFoe;
        sfx.play('whistle');
        hud.toast(`${nearFoe.def.name}に、仲間を向かわせた`);
      }
    }

    // 口笛：待機中の仲間もふくめて、全員を呼ぶ
    if (input.wasPressed('KeyG')) {
      const friends = bugs.list.filter((b) => b.tamed && b !== player.mount);
      if (friends.length) {
        for (const b of friends) b.setOrder('follow');
        coop.noteWhistle();
        sfx.play('whistle');
        hud.toast('口笛を吹いた。仲間がこちらへ向かってくる');
      } else {
        hud.toast('呼べる仲間がいない');
      }
    }

    // 近くのものに応じて、できる操作を決める
    const prompts = [];
    let special = null; // 虫に乗っているときの「特技」ボタン（タッチ用）
    const item = pickups.nearest(player.pos, PICKUP_RANGE);
    if (item) {
      prompts.push({ keyLabel: 'E', text: `${ITEMS[item.id].name}を拾う` });
      if (input.wasPressed('KeyE')) {
        pickups.collect(item, state.time);
        inventory.add(item.id);
        sfx.play('pickup');
      }
    }

    // 近くの仲間と、近くの野生の虫は、別々に探す（両方がそばにいても、どちらにも操作できるように）
    const nearFriend = bugs.nearest(player.pos, BUG_REACH, (b) => b.tamed && b !== player.mount && !b.mounted && !b.occupied);
    const nearStranger = bugs.nearest(player.pos, BUG_REACH + 3.2, (b) => !b.tamed && Math.abs(b.pos.y - player.pos.y) < 4 && (b.def.taming.method === 'patience' || Math.hypot(b.pos.x - player.pos.x, b.pos.z - player.pos.z) - b.def.radius < BUG_REACH)); // 高く飛んでいるときは、真下の虫は対象にしない
    let nearWild = null;
    if (player.isMounted) {
      const mount = player.mount;
      if (mount.cling) {
        state.everFlew = true;
        prompts.push({ keyLabel: 'W S A D', text: '幹を歩く' });
        prompts.push({ keyLabel: 'Space', text: '飛び立つ' });
      } else {
        if (mount.alt > 0.6 && !mount.onSurface) {
          state.everFlew = true;
          prompts.push({ hint: '地面に降りると、Rキーで降りられる' });
        } else {
          prompts.push({ keyLabel: 'R', text: '降りる', corner: 'left' }); // タッチでは左下の専用ボタン
          if (input.wasPressed('KeyR')) {
            player.dismount();
            sfx.play('off');
          }
        }
        const ability = mount.ability;
        // タッチでは、特技は右の丸ボタン1つだけ、攻撃はタップなので、下の案内には出さない
        if (ability && !input.isTouch) prompts.push({ keyLabel: ability.keyLabel, text: ability.text });
        if (ability) special = { code: ability.keyLabel === 'Space' ? 'Space' : 'ShiftLeft', text: ability.touchText || '特技' };
        if (mount.def.attack && !input.isTouch) prompts.push({ keyLabel: 'Q', text: mount.def.attack.name });
        if (mount.def.ability && mount.def.ability.cling) {
          const dTree = Math.hypot(mount.pos.x - world.tree.x, mount.pos.z - world.tree.z) - world.tree.r;
          if (dTree < 14) prompts.push({ hint: '木に向かって進むと、幹につかまれる' });
        }
      }
    } else if (nearFriend) {
      const near = nearFriend;
      if (near.isFainted) prompts.push({ hint: `${near.def.name}はひんしで動けない（のこり${Math.ceil(near.faintT)}秒）` });
      else if (near.def.rideable) {
        prompts.push({ keyLabel: 'R', text: '背中に乗る' });
        if (input.wasPressed('KeyR')) {
          player.rideOn(near);
          state.everRode = true;
          sfx.play('ride');
        }
      }
      // 仲間への指示：待機／追従
      const staying = near.order === 'stay';
      prompts.push({ keyLabel: 'T', text: staying ? 'ついてこさせる' : 'ここで待たせる' });
      if (input.wasPressed('KeyT')) {
        near.setOrder(staying ? 'follow' : 'stay');
        coop.noteOrder(near);
        sfx.play('order');
        hud.toast(staying ? `${near.def.name}：ついてくる` : `${near.def.name}：ここで待つ`);
      }
    }
    if (nearStranger) {
      const near = nearStranger;
      nearWild = near;
      const method = getTamingMethod(near.def);
      const action = method.getAction(near, ctx);
      if (action) {
        prompts.push(action);
        if (action.key && input.wasPressed(action.key)) {
          if (!coop.isGuest) near.feeder = 'host'; // 通信プレイ：仲間にした人が持ち主になる
          const done = coop.isGuest ? coop.guestFeed(near) : method.perform(near, ctx);
          if (done) {
            sfx.play('eat');
            hud.heart(near.screenX || 0, (near.screenY || 0) - 10);
          }
        }
      }
    }
    // 土管：ステージ（箱）の移動
    stages.update(dt, state.time);
    const doorNear = stages.phase ? null : stages.nearDoor();
    if (doorNear && !builder.active) prompts.unshift({ hint: `土管の奥へ入ると、${STAGE_NAMES[doorNear.to]}へ行ける（仲間もいっしょに来る）` });
    for (const ev of stages.events) {
      if (ev.kind === 'arrive') {
        coop.noteStage(player.pos.x, player.pos.z, -Math.sin(rig.yaw), -Math.cos(rig.yaw));
        sfx.play('tame');
        if (ev.stage === 'tropic') {
          state.biomeSeen = true;
          hud.toast(`「${BIOME.name}」に着いた。赤い土に、外国の植物とアリがいる`, 'good');
        } else hud.toast(`「${STAGE_NAMES.park}」にもどってきた`, 'good');
        save();
      }
    }
    stages.events.length = 0;
    // 記録から始めて、はじめから南の箱にいたとき
    if (!state.biomeSeen && inBiome(player.pos.x, player.pos.z, -2)) {
      state.biomeSeen = true;
      hud.toast(`「${BIOME.name}」に着いた。赤い土に、外国の植物とアリがいる`, 'good');
      save();
    }
    if (builder.active) {
      // 建築中の操作
      prompts.length = 0;
      prompts.push({ keyLabel: 'Q', text: `${builder.piece.name}を置く` });
      prompts.push({ keyLabel: 'Z X', text: '回す' });
      const built = builder.nearest(player.pos, 4);
      if (built) {
        prompts.push({ keyLabel: 'V', text: `${built.def.name}をこわす` });
        if (input.wasPressed('KeyV')) {
          if (coop.isGuest) coop.guestUnbuild(built);
          else builder.remove(built, ctx);
        }
      }
      prompts.push({ keyLabel: 'B', text: '終わる' });
    } else if (!player.isMounted) {
      // 正面に木やキノコがあれば、殴れることを知らせる
      const tool = held ? TOOLS[held] : PUNCH;
      const node = tool.kind === 'melee' ? harvest.find(player.pos.x, player.pos.z, -Math.sin(rig.yaw), -Math.cos(rig.yaw), tool.reach) : null;
      if (node) prompts.push({ keyLabel: 'Q', text: held ? `${node.name}を${ITEMS[held].name}でたたく` : `${node.name}を殴る` });
      else if (held) prompts.push({ keyLabel: 'Q', text: `${ITEMS[held].name}を${TOOLS[held].verb}` });
    }
    if (!builder.active && nearFoe && fighters.length) prompts.push({ keyLabel: 'Y', text: `仲間を${nearFoe.def.name}に向かわせる` });
    if (!builder.active && player.hp < player.maxHp * 0.7 && inventory.count('berry') > 0) prompts.push({ keyLabel: 'X', text: '木の実を食べる（体力を回復）' });
    hud.refreshGrowth(bugs.list);
    hud.setSpecial(special);
    input.autoRun = !player.isMounted;
    hud.setPrompts(prompts);
    hud.setGuide(guideText(nearWild));
    coop.update(dt);

    // 自動保存
    state.saveTimer -= dt;
    if (state.saveTimer <= 0) save();

    // カメラは、乗っているときは虫を中心に映す
    const mount = player.mount;
    const focus = mount ? mount.pos : player.pos;
    rig.update(dt, input, focus, mount ? mount.def.camLift : 1.0, world, mount ? mount.def.camDist : 1);

    // 昼と夜、天気
    env.update(dt, focus);
    hud.setClock(`${env.seasonName}・${env.phaseName}・${env.weatherName}`);
    if (env.phaseName !== lastPhase) {
      lastPhase = env.phaseName;
      if (lastPhase === '夜') hud.toast('夜になった。ホタルが出てくる');
      else if (lastPhase === '明け方') hud.toast('夜が明けてきた');
    }
    if (env.weatherName !== lastWeather) {
      lastWeather = env.weatherName;
      hud.toast(env.raining ? '雨が降ってきた。アリは巣にこもり、キノコが早く生える' : '雨が上がった');
    }
    // まわりの草を見えなくする半径。高く飛んでいるときは、真下の草を消さない
    const heroR = mount ? THREE.MathUtils.lerp(-2.2, mount.def.heroRadius, Math.max(0, 1 - (mount.onSurface ? 0 : mount.alt) / 8)) : 2.4;
    world.update(dt, state.visualTime, focus, camera, rig.viewDist, heroR);
    camera.updateMatrixWorld();
    updateLabels();
    measureQuality(dt);
  }

  // ---- はじまる前・一時停止中（景色だけ動かす）----
  function idle(dt) {
    if (!state.started) rig.yaw += dt * 0.05;
    rig.update(dt, input, player.pos, 1.0, world);
    world.update(dt, state.visualTime, player.pos, camera, rig.viewDist);
    coop.update(dt); // 一時停止中も、通信は切らない
  }

  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    state.visualTime += dt;
    // state.manual は自動の動作確認用。true の間は、確認側が1コマずつ進めるので、ここでは進めない
    // （両方が同時に進めると、動かすたびに結果が変わってしまい、確認が安定しない）
    if (state.running) {
      if (!state.manual) {
        state.time += dt;
        step(dt);
      }
    } else {
      idle(dt);
    }
    renderer.render(scene, camera);
    if (!(state.manual && state.running)) input.endFrame();
  }
  player.animate(0, 'ground');
  requestAnimationFrame(frame);

  // 動作確認用（開発時にブラウザのコンソールや自動テストから中を見るための窓口）
  window.__bugArk = { ach, settings, coop, state, player, bugs, pickups, inventory, tools, harvest, builder, hud, rig, world, input, quality, stages, applyQuality, run, step, renderer, scene, camera, save, collectSave, env, ctx, dex, attacks: ATTACKS };
}

boot();
