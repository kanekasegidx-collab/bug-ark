// キーボードとマウスの入力をまとめる
import { clamp } from './util.js';

const SENS_KEY = 'bugark.sensitivity';
export const SENS_MIN = 0.2;
export const SENS_MAX = 3;

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set(); // 押しっぱなしのキー
    this.pressed = new Set(); // このフレームで押されたキー（マウスの左クリックは 'Mouse0'）
    this.lookDX = 0;
    this.lookDY = 0;
    this.wheel = 0; // ホイール（道具の切りかえ）
    this.zoom = 0; // Ctrl+ホイール（視点の遠近）
    this.locked = false; // マウスを画面内に固定できているか
    this.lockEverWorked = false;
    this.dragMode = false; // 固定できない環境では、ドラッグで視点を回す
    this.dragging = false;
    this.onUnlock = null;
    this.sensitivity = 1; // 視点の感度（1が標準）
    this.avgMove = 6; // 最近のマウスの動きの平均（異常な値を見分けるために使う）

    // ---- 画面タッチでの操作（タブレット・スマホ）----
    this.isTouch = false; // 一度でも画面にさわったら true
    this.onTouchMode = null; // タッチ操作に切りかわったときに呼ばれる
    this.onStick = null; // 移動スティックの表示を更新するために呼ばれる
    this.held = new Set(); // 画面のボタンで押しっぱなしにしているキー
    this.stick = { id: null, ox: 0, oy: 0, x: 0, y: 0 }; // 左側をさわって動かす、移動スティック
    this.look = { id: null, x: 0, y: 0, t0: 0, travel: 0, timer: 0, long: false, dbl: false }; // 右側をなぞって、視点を回す（タップ・2回タップ・長押しも見わける）
    this.lastTap = { t: 0, x: 0, y: 0 };
    this.onLongPress = null; // 画面を長押ししたとき（メニューを開く）に呼ばれる
    this.autoRun = true; // スティックを端までたおすと走る（虫に乗っているときは切る）
    this.setupTouch(canvas);
    this.loadSensitivity();

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.held.clear();
      this.dragging = false;
    });

    document.addEventListener('pointerlockchange', () => {
      const now = document.pointerLockElement === canvas;
      const was = this.locked;
      this.locked = now;
      if (now) this.lockEverWorked = true;
      if (was && !now && this.onUnlock) this.onUnlock();
    });

    document.addEventListener('mousemove', (e) => {
      if (this.dragMode && this.dragging && e.buttons === 0) this.dragging = false; // ボタンを離したのを見逃したとき
      if (!(this.locked || (this.dragMode && this.dragging))) return;
      const mx = e.movementX || 0;
      const my = e.movementY || 0;
      // ブラウザによっては、マウスを固定している間に「一瞬だけ極端に大きな移動量」が紛れこむことがある。
      // そのまま使うと視点がいきなり反対を向いてしまうので、直前までの動きとかけ離れた値は捨てる。
      const mag = Math.hypot(mx, my);
      if (mag > 160 && mag > this.avgMove * 7 + 40) return;
      this.avgMove += (mag - this.avgMove) * 0.2;
      this.lookDX += mx;
      this.lookDY += my;
    });
    // ドラッグで視点を回す方式のとき、マウスが画面の外に出ても動きを受け取りつづける
    // （出入りのたびに移動量が大きく飛んで、視点が反対を向くのを防ぐ）
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.dragMode) return;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // 使えない環境では、下の「異常な値を捨てる」処理だけで対応する
      }
    });
    canvas.addEventListener('mousedown', (e) => {
      this.dragging = true;
      if (e.button === 0 && this.locked) this.pressed.add('Mouse0');
    });
    window.addEventListener('mouseup', () => (this.dragging = false));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      // 普通のホイールは道具の切りかえ。Ctrl を押しながらだと、視点の遠近
      if (e.ctrlKey) this.zoom += Math.sign(e.deltaY);
      else this.wheel += Math.sign(e.deltaY);
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setupTouch(canvas) {
    const STICK_RANGE = 58; // スティックを最大までたおす距離（画面上の長さ）
    const LOOK_SCALE = 2.6; // 指でなぞった長さを、マウスの移動量に直す倍率
    const LONG_MS = 480; // これ以上さわりつづけると「長押し」
    const LONG_MOVE = 14; // 長押し・タップとみなす、指の動きの上限（画面上の長さ）
    const TAP_MS = 260; // これより短くはなすと「タップ」
    window.addEventListener('touchstart', () => {
      if (this.isTouch) return;
      this.isTouch = true;
      if (this.onTouchMode) this.onTouchMode();
    }, { passive: true, capture: true });

    const start = (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.clientX < window.innerWidth * 0.42 && this.stick.id === null) {
          Object.assign(this.stick, { id: t.identifier, ox: t.clientX, oy: t.clientY, x: 0, y: 0 });
          if (this.onStick) this.onStick(this.stick, true);
        } else if (this.look.id === null) {
          const now = performance.now();
          const near = Math.hypot(t.clientX - this.lastTap.x, t.clientY - this.lastTap.y) < 60;
          const dbl = now - this.lastTap.t < 340 && near;
          Object.assign(this.look, { id: t.identifier, x: t.clientX, y: t.clientY, t0: now, travel: 0, long: false, dbl });
          clearTimeout(this.look.timer);
          // 2回タップの2回目：押しているあいだ、ジャンプ（飛べる虫なら上昇）
          if (dbl) this.hold('Space', true);
          else {
            this.look.timer = setTimeout(() => {
              if (this.look.id === t.identifier && this.look.travel < LONG_MOVE) {
                this.look.long = true;
                if (this.onLongPress) this.onLongPress();
              }
            }, LONG_MS);
          }
        }
      }
    };
    const move = (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier === this.stick.id) {
          let x = (t.clientX - this.stick.ox) / STICK_RANGE;
          let y = (t.clientY - this.stick.oy) / STICK_RANGE;
          const len = Math.hypot(x, y);
          if (len > 1) {
            x /= len;
            y /= len;
          }
          this.stick.x = x;
          this.stick.y = y;
          if (this.onStick) this.onStick(this.stick, true);
        } else if (t.identifier === this.look.id) {
          this.look.travel += Math.hypot(t.clientX - this.look.x, t.clientY - this.look.y);
          this.lookDX += (t.clientX - this.look.x) * LOOK_SCALE;
          this.lookDY += (t.clientY - this.look.y) * LOOK_SCALE;
          this.look.x = t.clientX;
          this.look.y = t.clientY;
        }
      }
    };
    const end = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this.stick.id) {
          Object.assign(this.stick, { id: null, x: 0, y: 0 });
          if (this.onStick) this.onStick(this.stick, false);
        } else if (t.identifier === this.look.id) {
          clearTimeout(this.look.timer);
          const quick = performance.now() - this.look.t0 < TAP_MS && this.look.travel < LONG_MOVE;
          if (this.look.dbl) this.hold('Space', false);
          else if (quick && !this.look.long && e.type === 'touchend') {
            // ちょんと触れた：手に持った物を使う・攻撃する
            this.press('KeyQ');
            this.lastTap = { t: performance.now(), x: t.clientX, y: t.clientY };
          }
          this.look.id = null;
        }
      }
    };
    canvas.addEventListener('touchstart', start, { passive: false });
    canvas.addEventListener('touchmove', move, { passive: false });
    canvas.addEventListener('touchend', end);
    canvas.addEventListener('touchcancel', end);
  }

  /** 画面のボタンから、キーを1回押したことにする */
  press(code) {
    this.pressed.add(code);
  }

  /** 画面のボタンから、キーを押しっぱなし／はなした、にする */
  hold(code, on) {
    if (on) {
      if (!this.held.has(code)) this.pressed.add(code);
      this.held.add(code);
    } else {
      this.held.delete(code);
    }
  }

  loadSensitivity() {
    try {
      const v = parseFloat(localStorage.getItem(SENS_KEY));
      if (Number.isFinite(v)) this.sensitivity = clamp(v, SENS_MIN, SENS_MAX);
    } catch {
      // 保存場所が使えない環境では、標準の感度のまま
    }
  }

  setSensitivity(v) {
    this.sensitivity = clamp(Math.round(v * 10) / 10, SENS_MIN, SENS_MAX);
    try {
      localStorage.setItem(SENS_KEY, String(this.sensitivity));
    } catch {
      // 保存できなくても、この回の遊びには反映される
    }
    return this.sensitivity;
  }

  /** マウスの固定を試す。成功なら true、できない環境なら false を返す。 */
  requestLock() {
    return new Promise((resolve) => {
      if (this.locked) return resolve(true);
      if (!this.canvas.requestPointerLock) return resolve(false);
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        document.removeEventListener('pointerlockchange', onChange);
        document.removeEventListener('pointerlockerror', onError);
        clearTimeout(timer);
        resolve(ok);
      };
      const onChange = () => finish(document.pointerLockElement === this.canvas);
      const onError = () => finish(false);
      document.addEventListener('pointerlockchange', onChange);
      document.addEventListener('pointerlockerror', onError);
      const timer = setTimeout(() => finish(document.pointerLockElement === this.canvas), 900);
      const plain = () => {
        try {
          const p = this.canvas.requestPointerLock();
          if (p && p.catch) p.catch(() => finish(false));
        } catch {
          finish(false);
        }
      };
      try {
        // 「生の入力」を使うと、マウスの移動量に異常な値が紛れこみにくい。使えない環境では通常の方法に切りかえる。
        const p = this.canvas.requestPointerLock({ unadjustedMovement: true });
        if (p && p.catch) {
          p.catch((err) => {
            if (err && err.name === 'NotSupportedError') plain();
            else finish(false);
          });
        }
      } catch {
        plain();
      }
    });
  }

  releaseLock() {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  down(code) {
    if (this.keys.has(code) || this.held.has(code)) return true;
    // スティックを端までたおすと走る
    if ((code === 'ShiftLeft' || code === 'ShiftRight') && this.autoRun && this.stick.id !== null && Math.hypot(this.stick.x, this.stick.y) > 0.93) return true;
    // 移動スティックは、たおした向きを W・A・S・D に直して伝える
    if (this.stick.id !== null) {
      const T = 0.38;
      if (code === 'KeyW') return this.stick.y < -T;
      if (code === 'KeyS') return this.stick.y > T;
      if (code === 'KeyA') return this.stick.x < -T;
      if (code === 'KeyD') return this.stick.x > T;
    }
    return false;
  }

  wasPressed(code) {
    return this.pressed.has(code);
  }

  /** フレームの最後に呼ぶ */
  endFrame() {
    this.pressed.clear();
    this.lookDX = 0;
    this.lookDY = 0;
    this.wheel = 0;
    this.zoom = 0;
  }
}
