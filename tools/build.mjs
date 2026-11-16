// ゲームを1つのHTMLファイルにまとめる。
//   npm run build … dist/index.html（そのまま公開できる完成ページ）と
//                   dist/artifact.html（Claudeのアーティファクト公開用の中身だけ版）を作る
//   npm run dev   … http://localhost:5173 で開ける。ページを開き直すたびに作り直す
import * as esbuild from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { makeIcon } from './icons.mjs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function build() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/main.js')],
    bundle: true,
    format: 'iife',
    minify: true,
    target: 'es2020',
    legalComments: 'none',
    write: false,
  });
  // HTMLに埋めこむので、スクリプトの終了タグと同じ文字列が出てこないようにする
  const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const css = await readFile(path.join(root, 'src/style.css'), 'utf8');
  const template = await readFile(path.join(root, 'src/page.html'), 'utf8');
  const fragment = template.replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js);
  // 公開用の完成ページには、スマホやパソコンに「アプリとして入れる」ための設定（PWA）をつける。
  // Claudeのアーティファクト用の版には、つけない（共有ページは、アプリとして入れられない仕組みのため）
  const full = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#2f6a3e">
<meta name="description" content="小人になって虫を飼いならす3Dゲーム">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" type="image/png" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="虫ARK">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<style>[hidden]{display:none!important}</style>
</head>
<body>
${fragment}
<script>
// 完成ページだけ：オフラインでも遊べるよう、サービスワーカーを登録する（確認用の ?noauto のときは登録しない）
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !/noauto/.test(location.search)) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
</script>
</body>
</html>
`;
  await mkdir(path.join(root, 'dist'), { recursive: true });
  await writeFile(path.join(root, 'dist/artifact.html'), fragment);
  await writeFile(path.join(root, 'dist/index.html'), full);
  await writePwaFiles(path.join(root, 'dist'), full);
  // GitHub Pages で公開するための置き場（docs フォルダ。設定画面で「docs」を選ぶ）。dist と同じ中身
  await mkdir(path.join(root, 'docs'), { recursive: true });
  await writeFile(path.join(root, 'docs/index.html'), full);
  await writePwaFiles(path.join(root, 'docs'), full);
  return full;
}

/** アプリとして入れるためのファイル一式（設定・オフライン用の仕組み・アイコン）を書き出す */
export async function writePwaFiles(dir, fullHtml) {
  const manifest = {
    name: '虫ARK',
    short_name: '虫ARK',
    description: '小人になって虫を飼いならす3Dゲーム',
    lang: 'ja',
    start_url: './',
    scope: './',
    display: 'fullscreen',
    display_override: ['fullscreen', 'standalone'],
    orientation: 'landscape',
    background_color: '#2f6a3e',
    theme_color: '#2f6a3e',
    icons: [
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
  // 中身が変わるたびに、保存しておく版の名前も変わる（古い版が残りつづけないように）
  const version = createHash('sha1').update(fullHtml).digest('hex').slice(0, 10);
  const sw = `// 虫ARK：オフラインでも遊べるようにする仕組み（build.mjs が作る）
const CACHE = 'bugark-${version}';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // ネットにつながっていれば最新を取り、つながらなければ保存してある版を使う
  e.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('index.html')))
  );
});
`;
  await writeFile(path.join(dir, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2));
  await writeFile(path.join(dir, 'sw.js'), sw);
  await writeFile(path.join(dir, 'icon-192.png'), makeIcon(192));
  await writeFile(path.join(dir, 'icon-512.png'), makeIcon(512));
  await writeFile(path.join(dir, 'icon-maskable-512.png'), makeIcon(512, { maskable: true }));
  await writeFile(path.join(dir, 'apple-touch-icon.png'), makeIcon(180, { maskable: true }));
}

/** 開発用の簡易サーバー。port に 0 を渡すと、空いている番号を自動で使う。 */
export function serve(port = 5173, { rebuild = true } = {}) {
  return new Promise((resolve) => {
    let cached = null;
    const TYPES = { '.webmanifest': 'application/manifest+json', '.js': 'text/javascript', '.png': 'image/png' };
    const server = http.createServer(async (req, res) => {
      try {
        if (rebuild || !cached) cached = await build();
        // アプリ用のファイル（設定・アイコン・オフライン用の仕組み）は、dist から返す
        const name = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\//, '');
        if (/^(manifest\.webmanifest|sw\.js|[\w-]+\.png)$/.test(name)) {
          const body = await readFile(path.join(root, 'dist', name));
          res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
          res.end(body);
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(cached);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(String(err));
      }
    });
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--serve')) {
    const server = await serve(5173);
    console.log(`http://localhost:${server.address().port} で開けます（止めるときは Ctrl+C）`);
  } else {
    await build();
    console.log('dist/index.html と dist/artifact.html を作りました');
  }
}
