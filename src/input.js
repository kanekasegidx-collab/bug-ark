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
    this.wheel = 0;
    this.locked = false; // マウスを画面内に固定できているか
    this.lockEverWorked = false;
    this.dragMode = false; // 固定できない環境では、ドラッグで視点を回す
    this.dragging = false;
    this.onUnlock = null;
    this.sensitivity = 1; // 視点の感度（1が標準）
    this.avgMove = 6; // 最近のマウスの動きの平均（異常な値を見分けるために使う）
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
      this.wheel += Math.sign(e.deltaY);
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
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
    return this.keys.has(code);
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
  }
}
