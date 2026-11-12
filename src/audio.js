// 効果音。音声ファイルは使わず、その場で音を合成している。
export class Sfx {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  /** ブラウザの決まりで、音は最初のクリックのあとにしか鳴らせない */
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
    } catch {
      this.ctx = null;
    }
  }

  tone(freq, start, dur, { type = 'sine', vol = 0.12, slideTo = null } = {}) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  play(name) {
    if (!this.ctx || this.muted) return;
    try {
      if (name === 'pickup') {
        this.tone(660, 0, 0.09, { type: 'triangle' });
        this.tone(990, 0.07, 0.12, { type: 'triangle' });
      } else if (name === 'eat') {
        for (let i = 0; i < 4; i++) this.tone(190 + i * 14, i * 0.14, 0.07, { type: 'square', vol: 0.05 });
      } else if (name === 'tame') {
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, i * 0.11, 0.3, { type: 'triangle', vol: 0.13 }));
      } else if (name === 'startle') {
        this.tone(520, 0, 0.18, { type: 'sine', slideTo: 240, vol: 0.09 });
      } else if (name === 'ride') {
        this.tone(220, 0, 0.12, { type: 'triangle', slideTo: 330 });
      } else if (name === 'off') {
        this.tone(330, 0, 0.12, { type: 'triangle', slideTo: 200 });
      }
    } catch {
      // 音が鳴らせなくても、遊びは止めない
    }
  }
}
