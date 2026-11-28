// 通信の土台：サーバーなしで、2台のブラウザを直接つなぐ（WebRTC）。
// つなぐときは、「合言葉」（文字列）を、ホスト→ゲスト→ホストの順に1回ずつ送り合う。
// 合言葉は、LINEやメールなどで送ればよい。

const STUN = [{ urls: 'stun:stun.l.google.com:19302' }];
const GATHER_LIMIT_MS = 3500; // 経路の候補を集める時間の上限

function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64(text) {
  const t = text.replace(/-/g, '+').replace(/_/g, '/');
  const s = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** 接続の情報（SDP）を、短い合言葉の文字列にする。圧縮が使えない環境では、そのまま文字にする */
export async function encodeCode(kind, sdp) {
  const raw = new TextEncoder().encode(JSON.stringify({ k: kind, s: sdp }));
  if (typeof CompressionStream !== 'undefined') {
    try {
      return 'MK1Z' + toB64(await pipe(raw, new CompressionStream('deflate-raw')));
    } catch {
      /* 圧縮できなければ、そのまま */
    }
  }
  return 'MK1R' + toB64(raw);
}

export async function decodeCode(text) {
  const t = String(text || '').replace(/\s+/g, '');
  const head = t.slice(0, 4);
  if (head !== 'MK1Z' && head !== 'MK1R') throw new Error('合言葉の形がちがいます');
  let raw = fromB64(t.slice(4));
  if (head === 'MK1Z') raw = await pipe(raw, new DecompressionStream('deflate-raw'));
  const obj = JSON.parse(new TextDecoder().decode(raw));
  if (!obj || (obj.k !== 'offer' && obj.k !== 'answer') || typeof obj.s !== 'string') throw new Error('合言葉の中身がおかしいです');
  return obj;
}

export class Link {
  /** useStun: false にすると、同じネットワークの中だけでつなぐ（動作確認用） */
  constructor({ useStun = true } = {}) {
    this.useStun = useStun;
    this.pc = null;
    this.dc = null;
    this.open = false;
    this.onmessage = null;
    this.onopen = null;
    this.onclose = null;
    this.bytesIn = 0;
    this.bytesOut = 0;
  }

  makePc() {
    const pc = new RTCPeerConnection({ iceServers: this.useStun ? STUN : [] });
    pc.addEventListener('connectionstatechange', () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) this.closed();
    });
    this.pc = pc;
    return pc;
  }

  bind(dc) {
    this.dc = dc;
    dc.addEventListener('open', () => {
      this.open = true;
      if (this.onopen) this.onopen();
    });
    dc.addEventListener('close', () => this.closed());
    dc.addEventListener('message', (e) => {
      this.bytesIn += e.data.length;
      let msg = null;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (this.onmessage) this.onmessage(msg);
    });
  }

  closed() {
    if (!this.pc) return;
    const was = this.open;
    this.open = false;
    try {
      this.pc.close();
    } catch {
      /* すでに閉じている */
    }
    this.pc = null;
    this.dc = null;
    if (was && this.onclose) this.onclose();
  }

  async gather(pc) {
    if (pc.iceGatheringState !== 'complete') {
      await new Promise((resolve) => {
        const done = () => {
          if (pc.iceGatheringState === 'complete') {
            pc.removeEventListener('icegatheringstatechange', done);
            resolve();
          }
        };
        pc.addEventListener('icegatheringstatechange', done);
        setTimeout(resolve, GATHER_LIMIT_MS);
      });
    }
    return pc.localDescription.sdp;
  }

  /** ホスト：部屋をつくって、ゲストに送る合言葉を返す */
  async host() {
    const pc = this.makePc();
    this.bind(pc.createDataChannel('game', { ordered: true }));
    await pc.setLocalDescription(await pc.createOffer());
    return encodeCode('offer', await this.gather(pc));
  }

  /** ホスト：ゲストから返ってきた合言葉を受けとって、つなぐ */
  async accept(code) {
    const o = await decodeCode(code);
    if (o.k !== 'answer') throw new Error('これは「返事」の合言葉ではありません。ゲストが作った合言葉を貼ってください');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: o.s });
  }

  /** ゲスト：ホストの合言葉を受けとって、返事の合言葉を返す */
  async join(code) {
    const o = await decodeCode(code);
    if (o.k !== 'offer') throw new Error('これは「部屋」の合言葉ではありません。ホストが作った合言葉を貼ってください');
    const pc = this.makePc();
    pc.addEventListener('datachannel', (e) => this.bind(e.channel));
    await pc.setRemoteDescription({ type: 'offer', sdp: o.s });
    await pc.setLocalDescription(await pc.createAnswer());
    return encodeCode('answer', await this.gather(pc));
  }

  send(obj) {
    if (!this.open || !this.dc || this.dc.readyState !== 'open') return false;
    const text = JSON.stringify(obj);
    this.bytesOut += text.length;
    this.dc.send(text);
    return true;
  }

  close() {
    this.closed();
  }
}
