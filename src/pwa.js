// 「アプリとして入れる」ためのボタンと案内（完成ページだけで働く。Claudeの共有ページには設定がないので、何も出ない）
export function setupInstall() {
  const btn = document.getElementById('install-btn');
  const hint = document.getElementById('install-hint');
  if (!btn || !hint) return;
  // 完成ページには <link rel="manifest"> がある。無ければ、入れられない場所なので何もしない
  if (!document.querySelector('link[rel="manifest"]')) return;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches || window.navigator.standalone;
  if (standalone) return; // すでにアプリとして開いている
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    btn.hidden = false;
    hint.hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    btn.hidden = true;
    hint.hidden = true;
  });
  btn.addEventListener('click', async () => {
    if (!deferred) return;
    deferred.prompt();
    try {
      await deferred.userChoice;
    } catch {
      // 選ばなかった場合は、何もしない
    }
    deferred = null;
    btn.hidden = true;
  });
  // iPhone・iPad の Safari には、入れるためのボタンを出す仕組みがないので、手順を案内する
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) hint.hidden = false;
}
