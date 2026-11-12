// 自動の動作確認：実際にブラウザで起動し、拾う → 餌をあげる → 仲間になる → 乗る、を一通り試す。
//   npm test                  … 確認だけ行う
//   SHOTS=フォルダ npm test    … 各場面の画面写真も保存する（SCALE=2 で高精細）
// Playwright（ブラウザ自動操作ツール）が入っている環境で動く。
// 確認用の環境は3D描画がとても遅いことがあるので、キー入力は本物を送り、
// 時間の経過だけはゲームの進行処理を直接まわして早送りしている。
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { build, serve } from './build.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const shotsDir = process.env.SHOTS || '';
const scale = Number(process.env.SCALE || 1);
const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? '  OK ' : ' NG  '} ${label}`);
  if (!ok) failures.push(label);
};

await build();
const server = await serve(0, { rebuild: false });
const url = `http://127.0.0.1:${server.address().port}/?noauto`;
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: scale });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
// 確認用の環境は外部のフォント配信に届かないことがあるので、空の応答を返して待たないようにする
await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));

const game = (fn, arg) => page.evaluate(fn, arg);
/** ゲーム内の時間を n フレームぶん（1フレーム=1/30秒）早送りする */
const advance = (n) => game((count) => {
  const g = window.__bugArk;
  for (let i = 0; i < count; i++) {
    g.state.time += 1 / 30;
    g.state.visualTime += 1 / 30;
    g.step(1 / 30);
    g.input.endFrame();
  }
}, n);
/** 条件が成り立つまで早送りする。ゲーム内で maxSec 秒たっても成り立たなければ失敗 */
const until = async (fn, arg, maxSec = 40) => {
  for (let t = 0; t <= maxSec * 30; t += 5) {
    if (await game(fn, arg)) return;
    await advance(5);
  }
  throw new Error(`時間切れ：${fn.toString().slice(0, 90)}`);
};
const tap = async (key) => {
  await page.keyboard.down(key);
  await advance(2);
  await page.keyboard.up(key);
  await advance(1);
};
const realFrames = (n = 2) => game((count) => new Promise((res) => {
  const tick = () => (count-- <= 0 ? res() : requestAnimationFrame(tick));
  requestAnimationFrame(tick);
}), n);
/** 確認中は描画を止めて速くする。画面写真を撮るときだけ描画を戻す。 */
const setRendering = (on) => game((enabled) => {
  const g = window.__bugArk;
  g.realRender = g.realRender || g.renderer.render.bind(g.renderer);
  g.renderer.render = enabled ? g.realRender : () => {};
}, on);
const shot = async (name) => {
  if (!shotsDir) return;
  await mkdir(shotsDir, { recursive: true });
  await setRendering(true);
  await realFrames(2); // 本当に描画された画面を撮る
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) });
  await setRendering(false);
};
const lookAtBug = (index, dist = 5.5, side = 0.5) => game(({ index, dist, side }) => {
  const g = window.__bugArk;
  const b = g.bugs.list[index];
  g.rig.yaw = Math.atan2(-(b.pos.x - g.player.pos.x), -(b.pos.z - g.player.pos.z)) + side;
  g.rig.pitch = 0.3;
  g.rig.dist = g.rig.distTarget = dist;
  g.rig.focus.copy(g.player.pos);
}, { index, dist, side });

try {
  await page.goto(url);
  await page.waitForFunction(() => !!window.__bugArk, null, { timeout: 60000 });
  check(true, 'ページが開き、ゲームが組み立てられる');
  await realFrames(2);
  check(await game(() => window.__bugArk.renderer.info.render.triangles > 1000), '3Dの景色が描画されている');
  await shot('01-start');
  await setRendering(false);

  await page.click('#start-btn');
  await page.waitForFunction(() => window.__bugArk.state.running, null, { timeout: 30000 });
  check(true, '「はじめる」で開始できる');
  await advance(5);
  await shot('02-field');

  // 歩く
  const p0 = await game(() => ({ x: window.__bugArk.player.pos.x, z: window.__bugArk.player.pos.z }));
  await page.keyboard.down('KeyW');
  await until((p) => Math.hypot(window.__bugArk.player.pos.x - p.x, window.__bugArk.player.pos.z - p.z) > 1.5, p0, 5);
  await page.keyboard.up('KeyW');
  check(true, 'Wキーで歩ける');

  // ジャンプ
  await page.keyboard.down('Space');
  await until(() => !window.__bugArk.player.onGround, null, 2);
  await page.keyboard.up('Space');
  const peak = await game(() => window.__bugArk.player.pos.y - window.__bugArk.world.heightAt(window.__bugArk.player.pos.x, window.__bugArk.player.pos.z));
  await until(() => window.__bugArk.player.onGround, null, 4);
  check(peak > 0, 'スペースでジャンプして着地できる');

  // 木の実を5つ拾う
  for (let i = 0; i < 5; i++) {
    await game(() => {
      const g = window.__bugArk;
      const it = g.pickups.list.find((p) => p.id === 'berry' && !p.taken);
      g.player.pos.set(it.x + 0.8, it.y, it.z);
    });
    await advance(3);
    if (i === 0) await shot('03-pickup-prompt');
    await tap('KeyE');
  }
  check((await game(() => window.__bugArk.inventory.count('berry'))) === 5, 'Eキーで木の実を拾える（5つ）');

  // ほかの素材も1つずつ拾う
  for (const id of ['twig', 'pebble', 'leaf', 'mushroom']) {
    await game((itemId) => {
      const g = window.__bugArk;
      const it = g.pickups.list.find((p) => p.id === itemId && !p.taken);
      g.player.pos.set(it.x + 0.8, it.y, it.z);
    }, id);
    await advance(3);
    await tap('KeyE');
  }
  check(await game(() => ['twig', 'pebble', 'leaf', 'mushroom'].every((id) => window.__bugArk.inventory.count(id) === 1)), '枝・石・葉っぱ・キノコも拾える');

  await tap('KeyI');
  check(await game(() => !document.getElementById('inventory').hidden), 'Iキーで持ち物の一覧が開く');
  await shot('04-inventory');
  await tap('KeyI');

  // ダンゴムシに餌をあげる
  await game(() => {
    const g = window.__bugArk;
    const b = g.bugs.list[0];
    g.player.pos.set(b.pos.x - 2.6, b.pos.y, b.pos.z - 1.2);
  });
  await lookAtBug(0);
  await advance(20);
  check(await game(() => document.getElementById('prompts').textContent.includes('木の実をあげる')), '近づくと「F 木の実をあげる」の案内が出る');
  await shot('05-feed-prompt');
  for (let i = 0; i < 5; i++) {
    await until(() => !window.__bugArk.bugs.list[0].isEating && !window.__bugArk.bugs.list[0].isCurled, null, 10);
    await tap('KeyF');
    if (i === 2) {
      await advance(8);
      await shot('06-feeding');
    }
  }
  check((await game(() => window.__bugArk.inventory.count('berry'))) === 0, 'Fキーで木の実をあげると、木の実が減る');
  await until(() => window.__bugArk.bugs.list[0].tamed, null, 6);
  check(true, '5回あげると仲間になる');
  await advance(10);
  await shot('07-tamed');

  // ついてくる（離す操作と距離の計測を一度に行い、その間にゲームが進まないようにする）
  const before = await game(() => {
    const g = window.__bugArk;
    g.player.pos.x -= 9;
    g.player.pos.z -= 6;
    return Math.hypot(g.bugs.list[0].pos.x - g.player.pos.x, g.bugs.list[0].pos.z - g.player.pos.z);
  });
  await until(() => {
    const g = window.__bugArk;
    return Math.hypot(g.bugs.list[0].pos.x - g.player.pos.x, g.bugs.list[0].pos.z - g.player.pos.z) < 3.6;
  }, null, 15);
  check(before > 8, `離れると、仲間のダンゴムシがついてくる（離した距離 ${before.toFixed(1)}）`);

  // 乗る・進む・降りる
  await until(() => !window.__bugArk.bugs.list[0].following, null, 10);
  await tap('KeyR');
  check(await game(() => window.__bugArk.player.isMounted), 'Rキーで背中に乗れる');
  const b0 = await game(() => ({ x: window.__bugArk.bugs.list[0].pos.x, z: window.__bugArk.bugs.list[0].pos.z }));
  await page.keyboard.down('KeyW');
  await until((p) => Math.hypot(window.__bugArk.bugs.list[0].pos.x - p.x, window.__bugArk.bugs.list[0].pos.z - p.z) > 6, b0, 10);
  await shot('08-riding');
  await page.keyboard.up('KeyW');
  check(true, '乗ったままWキーで移動できる');
  await advance(30);
  await tap('KeyR');
  check(await game(() => !window.__bugArk.player.isMounted), 'Rキーで降りられる');

  // 走って近づくと丸くなる
  await game(() => {
    const g = window.__bugArk;
    const b = g.bugs.list[1];
    g.player.pos.set(b.pos.x - 7, b.pos.y, b.pos.z);
    g.rig.yaw = Math.atan2(-1, 0);
    g.rig.focus.copy(g.player.pos);
  });
  await advance(2);
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await until(() => window.__bugArk.bugs.list[1].state === 'curl', null, 6);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  await until(() => window.__bugArk.bugs.list[1].curl > 0.9, null, 3);
  check(true, '走って近づくと、ダンゴムシが丸くなる');
  await lookAtBug(1, 4.5, 0.4);
  await advance(3);
  await shot('09-curled');

  check(errors.length === 0, `エラーが出ていない${errors.length ? `：${errors.slice(0, 3).join(' / ')}` : ''}`);
} catch (err) {
  failures.push(String(err));
  console.log(' NG   途中で止まりました:', String(err).split('\n')[0]);
  if (errors.length) console.log('      ブラウザのエラー:', errors.slice(0, 5).join(' / '));
  await shot('99-failure').catch(() => {});
} finally {
  await browser.close();
  server.close();
}

console.log(failures.length ? `\n${failures.length}件の問題があります` : '\nすべて確認できました');
process.exit(failures.length ? 1 : 0);
