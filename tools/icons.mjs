// アプリのアイコン（PNG）を、コードで描いて作る。画像ファイルは用意しない決まりなので、形と色はここで決めている。
// （カブトムシを上から見た絵。丸い角のアイコンと、端末が形を切りぬく「マスク用」の2種類を作る）
import { deflateSync } from 'node:zlib';

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 8bit
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const BG_TOP = hex(0x6fae5e);
const BG_BOTTOM = hex(0x2f6a3e);
const SHELL_TOP = hex(0xa5522a);
const SHELL_BOTTOM = hex(0x5b2a16);
const DARK = hex(0x2a1a12);
const LEG = hex(0x3a2418);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** 点 (u,v)（-1〜1）の色を返す。null なら透明 */
function shade(u, v, maskable) {
  // 背景：丸い角の四角（マスク用は、全面をぬる）
  if (!maskable) {
    const r = 0.26;
    const qx = Math.abs(u) - (1 - r);
    const qy = Math.abs(v) - (1 - r);
    if (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) > r) return null;
  }
  let col = mix(BG_TOP, BG_BOTTOM, (v + 1) / 2);
  // カブトムシ（上から見た形）。マスク用は、真ん中の小さめの範囲におさめる
  const k = maskable ? 0.62 : 0.8;
  const x = u / k;
  const y = v / k + 0.04;
  const inEllipse = (cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  // 脚（左右3本ずつ）
  for (const s of [-1, 1]) {
    for (const [y0, y1, reach] of [[-0.12, -0.3, 0.74], [0.12, 0.06, 0.82], [0.34, 0.5, 0.7]]) {
      const t = (Math.abs(x) - 0.3) / (reach - 0.3);
      if (x * s > 0.28 && t <= 1) {
        const ly = y0 + (y1 - y0) * t;
        if (Math.abs(y - ly) < 0.035) col = LEG;
      }
    }
  }
  // ツノ（頭から前へ。先が二またに分かれる）
  const hornOn = y < -0.45 && y > -0.88 && Math.abs(x) < 0.05 + (y > -0.7 ? 0 : (-0.7 - y) * 0.45) && Math.abs(x) > (y < -0.72 ? 0.02 : -1);
  if (hornOn) col = DARK;
  if (inEllipse(0, -0.4, 0.22, 0.17)) col = DARK; // 頭
  if (inEllipse(0, -0.3, 0.3, 0.14) && y < -0.2) col = DARK; // 胸の前
  // 体（背中のはね）
  if (inEllipse(0, 0.12, 0.4, 0.5)) {
    const t = (y - -0.38) / 1.0;
    col = mix(SHELL_TOP, SHELL_BOTTOM, Math.min(1, Math.max(0, t)));
    // つや
    if (inEllipse(-0.14, -0.02, 0.1, 0.22)) col = mix(col, [255, 220, 190], 0.28);
    // 背中の中心のすじ
    if (Math.abs(x) < 0.012 && y > -0.1) col = DARK;
  }
  return col;
}

/** size × size の PNG を作る（3×3 の細かさで滑らかにする） */
export function makeIcon(size, { maskable = false } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const N = 3;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const u = ((px + (sx + 0.5) / N) / size) * 2 - 1;
          const v = ((py + (sy + 0.5) / N) / size) * 2 - 1;
          const c = shade(u, v, maskable);
          if (c) {
            r += c[0]; g += c[1]; b += c[2]; a += 1;
          }
        }
      }
      const i = (py * size + px) * 4;
      if (a > 0) {
        rgba[i] = r / a;
        rgba[i + 1] = g / a;
        rgba[i + 2] = b / a;
      }
      rgba[i + 3] = Math.round((a / (N * N)) * 255);
    }
  }
  return encodePng(size, size, rgba);
}
