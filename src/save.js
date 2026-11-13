// 遊びの記録（持ち物・仲間・建てた物など）を、このブラウザに保存する
// 保存場所はブラウザの中だけ。別の端末や別のブラウザには引きつがれない。
// 環境によっては保存場所が使えないことがあるので、失敗してもゲームは止めない。
const KEY = 'bugark.save.v1';

export function readSave() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** 保存する。成功したら true */
export function writeSave(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function clearSave() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // 消せなくても、ゲームは続けられる
  }
}
