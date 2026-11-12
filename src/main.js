// ゲーム全体の組み立てと、毎フレームの進行
import * as THREE from 'three';
import { Input } from './input.js';
import { createWorld } from './world.js';
import { Player } from './player.js';
import { CameraRig } from './camera.js';
import { Pickups, ITEMS } from './items.js';
import { Inventory } from './inventory.js';
import { Bugs } from './bugs/index.js';
import { getTamingMethod } from './taming/index.js';
import { Hud } from './hud.js';
import { Sfx } from './audio.js';

const PICKUP_RANGE = 2.3;
const BUG_RANGE = 3.8;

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
  const input = new Input(canvas);
  const player = new Player(scene, world);
  const rig = new CameraRig(camera);
  const pickups = new Pickups(scene, world);
  const inventory = new Inventory();
  const bugs = new Bugs(scene, world);
  const sfx = new Sfx();

  const state = {
    running: false,
    started: false,
    time: 0, // ゲーム内の経過時間（一時停止中は進まない）
    visualTime: 0, // 草のゆれなど、見た目だけの時間（常に進む）
    everRode: false,
    hintedStartle: false,
    hintedDrag: false,
  };
  const ctx = { player, world, inventory, bugs, time: 0 };

  inventory.onChange((id) => hud.renderItems(inventory, id));
  hud.renderItems(inventory);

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
    world.sun.castShadow = level < 3;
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
        hud.toast('マウスをドラッグすると、視点を回せます');
      }
    } else {
      hud.showOverlay('pause', 'もう一度ボタンを押してください');
    }
  }
  hud.el.startBtn.addEventListener('click', begin);
  input.onUnlock = () => {
    if (state.running) pause();
  };
  hud.showOverlay('start');

  // ---- 進行のヒント ----
  function guideText(nearWild) {
    const tamedAny = bugs.list.some((b) => b.tamed);
    if (!tamedAny) {
      const berries = inventory.count('berry');
      const inProgress = bugs.list.some((b) => b.trust > 0);
      if (berries === 0) return inProgress ? '木の実がなくなった。もう一度集めよう' : '光っている赤い木の実を探して、Eキーで拾おう';
      if (nearWild) {
        const s = nearWild.trustSteps;
        return `Fキーで木の実をあげよう（仲間になるまで あと${s.total - s.done}回）`;
      }
      return 'ダンゴムシを探して、歩いてそっと近づこう（走ると丸くなる）';
    }
    if (!state.everRode) return '仲間のダンゴムシに近づいて、Rキーで背中に乗ろう';
    return '草むらを自由に探検しよう。ほかのダンゴムシも仲間にできる';
  }

  // ---- 虫の名札を画面上の位置に合わせる ----
  const v = new THREE.Vector3();
  function updateLabels() {
    const w = app.clientWidth;
    const h = app.clientHeight;
    for (const b of bugs.list) {
      v.set(b.pos.x, b.pos.y + b.def.labelHeight + (b.mounted ? 1.3 : 0) + b.curl * 0.3, b.pos.z);
      const dPlayer = Math.hypot(b.pos.x - player.pos.x, b.pos.z - player.pos.z);
      const inRange = b.tamed ? dPlayer < 40 : b.trust > 0 ? dPlayer < 26 : dPlayer < 9;
      v.applyMatrix4(camera.matrixWorldInverse);
      const inFront = v.z < -0.2;
      v.applyMatrix4(camera.projectionMatrix);
      const visible = inRange && inFront && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
      b.screenX = (v.x * 0.5 + 0.5) * w;
      b.screenY = (-v.y * 0.5 + 0.5) * h;
      hud.updateBugLabel(b, b.screenX, b.screenY, visible);
    }
  }

  // ---- 1フレームぶんのゲーム進行 ----
  function step(dt) {
    ctx.time = state.time;
    if (input.wasPressed('KeyI')) hud.toggleInventory();
    if (input.wasPressed('KeyH')) hud.toggleHelp();
    if (input.dragMode && input.wasPressed('Escape')) {
      pause();
      return;
    }

    player.update(dt, input, rig.yaw, bugs.list);
    bugs.update(dt, ctx);
    pickups.update(dt, state.time);

    for (const b of bugs.list) {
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
        }
      }
      b.events.length = 0;
    }

    // 近くのものに応じて、できる操作を決める
    const prompts = [];
    const item = pickups.nearest(player.pos, PICKUP_RANGE);
    if (item) {
      prompts.push({ keyLabel: 'E', text: `${ITEMS[item.id].name}を拾う` });
      if (input.wasPressed('KeyE')) {
        pickups.collect(item, state.time);
        inventory.add(item.id);
        sfx.play('pickup');
      }
    }

    const near = bugs.nearest(player.pos, BUG_RANGE, (b) => b !== player.mount);
    let nearWild = null;
    if (player.isMounted) {
      prompts.push({ keyLabel: 'R', text: '降りる' });
      if (input.wasPressed('KeyR')) {
        player.dismount();
        sfx.play('off');
      }
    } else if (near && near.tamed && near.def.rideable) {
      prompts.push({ keyLabel: 'R', text: '背中に乗る' });
      if (input.wasPressed('KeyR')) {
        player.rideOn(near);
        state.everRode = true;
        sfx.play('ride');
      }
    }
    if (near && !near.tamed) {
      nearWild = near;
      const method = getTamingMethod(near.def);
      const action = method.getAction(near, ctx);
      if (action) {
        prompts.push(action);
        if (action.key && input.wasPressed(action.key) && method.perform(near, ctx)) {
          sfx.play('eat');
          hud.heart(near.screenX || 0, (near.screenY || 0) - 10);
        }
      }
    }
    hud.setPrompts(prompts);
    hud.setGuide(guideText(nearWild));

    rig.update(dt, input, player.pos, player.isMounted ? 1.45 : 1.0, world);
    world.update(dt, state.visualTime, player.pos, camera, rig.viewDist);
    camera.updateMatrixWorld();
    updateLabels();
    measureQuality(dt);
  }

  // ---- はじまる前・一時停止中（景色だけ動かす）----
  function idle(dt) {
    if (!state.started) rig.yaw += dt * 0.05;
    rig.update(dt, input, player.pos, 1.0, world);
    world.update(dt, state.visualTime, player.pos, camera, rig.viewDist);
  }

  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    state.visualTime += dt;
    if (state.running) {
      state.time += dt;
      step(dt);
    } else {
      idle(dt);
    }
    renderer.render(scene, camera);
    input.endFrame();
  }
  player.animate(0, 'ground');
  requestAnimationFrame(frame);

  // 動作確認用（開発時にブラウザのコンソールや自動テストから中を見るための窓口）
  window.__bugArk = { state, player, bugs, pickups, inventory, rig, world, input, quality, applyQuality, run, step, renderer, scene, camera };
}

boot();
