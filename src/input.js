// キーボードとマウスの入力をまとめる
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set(); // 押しっぱなしのキー
    this.pressed = new Set(); // このフレームで押されたキー
    this.lookDX = 0;
    this.lookDY = 0;
    this.wheel = 0;
    this.locked = false; // マウスを画面内に固定できているか
    this.lockEverWorked = false;
    this.dragMode = false; // 固定できない環境では、ドラッグで視点を回す
    this.dragging = false;
    this.onUnlock = null;

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    document.addEventListener('pointerlockchange', () => {
      const now = document.pointerLockElement === canvas;
      const was = this.locked;
      this.locked = now;
      if (now) this.lockEverWorked = true;
      if (was && !now && this.onUnlock) this.onUnlock();
    });

    document.addEventListener('mousemove', (e) => {
      if (this.locked || (this.dragMode && this.dragging)) {
        this.lookDX += e.movementX || 0;
        this.lookDY += e.movementY || 0;
      }
    });
    canvas.addEventListener('mousedown', () => (this.dragging = true));
    window.addEventListener('mouseup', () => (this.dragging = false));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.wheel += Math.sign(e.deltaY);
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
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
      const timer = setTimeout(() => finish(document.pointerLockElement === this.canvas), 700);
      try {
        const p = this.canvas.requestPointerLock();
        if (p && p.catch) p.catch(() => finish(false));
      } catch {
        finish(false);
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
