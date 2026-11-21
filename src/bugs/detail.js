// 虫の形の細かさ（ポリゴン数）の倍率。ふだんは 1（いまの粗さ）。
// URL の末尾に ?detail=3 のようにつけると、細かい版を見られる（ポリゴン数の見本用。重さの確認に使う）。
// 倍率は「三角形の数」のおおよその倍数ではなく、円の分割数にかける数。三角形の数は、ほぼ倍率の2乗でふえる。
const raw = typeof location !== 'undefined' ? Number(new URLSearchParams(location.search).get('detail')) : 1;
export const DETAIL = Number.isFinite(raw) && raw >= 1 && raw <= 8 ? raw : 1;

/** 円の分割数（ふだんの値 n に、倍率をかける） */
export const seg = (n) => Math.max(3, Math.round(n * DETAIL));

/** 正二十面体の細かさ（ふだんの値 d に、倍率に応じて足す） */
export const ico = (d) => d + Math.round(Math.log2(DETAIL));
