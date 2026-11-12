// ゲームを1つのHTMLファイルにまとめる。
//   npm run build … dist/index.html（そのまま公開できる完成ページ）と
//                   dist/artifact.html（Claudeのアーティファクト公開用の中身だけ版）を作る
//   npm run dev   … http://localhost:5173 で開ける。ページを開き直すたびに作り直す
import * as esbuild from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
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
  const full = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>[hidden]{display:none!important}</style>
</head>
<body>
${fragment}
</body>
</html>
`;
  await mkdir(path.join(root, 'dist'), { recursive: true });
  await writeFile(path.join(root, 'dist/artifact.html'), fragment);
  await writeFile(path.join(root, 'dist/index.html'), full);
  return full;
}

/** 開発用の簡易サーバー。port に 0 を渡すと、空いている番号を自動で使う。 */
export function serve(port = 5173, { rebuild = true } = {}) {
  return new Promise((resolve) => {
    let cached = null;
    const server = http.createServer(async (req, res) => {
      try {
        if (rebuild || !cached) cached = await build();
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
