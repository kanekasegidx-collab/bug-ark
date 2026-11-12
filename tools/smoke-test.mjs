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

  // ======== ここから、ためし版2で足した機能の確認 ========
  /** 虫から dist だけ離れた場所（マップの中心側）に小人を置き、虫のほうを向かせる */
  const near = (index, dist) => game(({ index, dist }) => {
    const g = window.__bugArk;
    const b = g.bugs.list[index];
    const len = Math.hypot(b.pos.x, b.pos.z) || 1;
    const ux = -b.pos.x / len;
    const uz = -b.pos.z / len;
    g.player.pos.set(b.pos.x + ux * dist, b.pos.y, b.pos.z + uz * dist);
    g.player.knockX = g.player.knockZ = 0;
    g.rig.yaw = Math.atan2(ux, uz); // 虫のほうを向く
    g.rig.focus.copy(g.player.pos);
  }, { index, dist });
  const distTo = (index) => game((i) => {
    const g = window.__bugArk;
    return Math.hypot(g.bugs.list[i].pos.x - g.player.pos.x, g.bugs.list[i].pos.z - g.player.pos.z);
  }, index);

  // 待機の指示
  await near(0, 2.4);
  await advance(3);
  await tap('KeyT');
  check(await game(() => window.__bugArk.bugs.list[0].order === 'stay'), 'Tキーで「待機」を指示できる');
  const stay0 = await game(() => ({ x: window.__bugArk.bugs.list[0].pos.x, z: window.__bugArk.bugs.list[0].pos.z }));
  await near(0, 24);
  await advance(90);
  check(await game((p) => Math.hypot(window.__bugArk.bugs.list[0].pos.x - p.x, window.__bugArk.bugs.list[0].pos.z - p.z) < 0.3, stay0), '待機中は、離れてもその場で待つ');
  await lookAtBug(0, 7.5, 0);
  await advance(3);
  const pinInfo = await game(() => {
    const g = window.__bugArk;
    const rec = g.hud.labelEls.get(g.bugs.list[0]);
    return { pin: rec.el.classList.contains('pin'), cls: rec.el.className, hidden: rec.el.hidden, mode: rec.mode, d: Math.hypot(g.bugs.list[0].pos.x - g.player.pos.x, g.bugs.list[0].pos.z - g.player.pos.z), markers: g.state.markers };
  });
  check(pinInfo.pin, `遠くにいる仲間には、目印が出る${pinInfo.pin ? '' : ` ${JSON.stringify(pinInfo)}`}`);
  await shot('10-marker');
  await game(() => { window.__bugArk.rig.yaw += Math.PI; });
  await advance(3);
  check(await game(() => {
    const g = window.__bugArk;
    const rec = g.hud.labelEls.get(g.bugs.list[0]);
    return rec.el.classList.contains('pin') && !rec.arrow.hidden;
  }), '画面の外にいる仲間は、画面のふちに方向つきで出る');
  await tap('KeyG');
  check(await game(() => window.__bugArk.bugs.list[0].order === 'follow'), 'Gキー（口笛）で「追従」に戻る');
  await until(() => {
    const g = window.__bugArk;
    return Math.hypot(g.bugs.list[0].pos.x - g.player.pos.x, g.bugs.list[0].pos.z - g.player.pos.z) < 4;
  }, null, 20);
  check(true, '呼ぶと、仲間がそばまで来る');

  // 感度
  const sens0 = await game(() => window.__bugArk.input.sensitivity);
  await tap('Period');
  const sens1 = await game(() => window.__bugArk.input.sensitivity);
  await tap('Comma');
  const sens2 = await game(() => window.__bugArk.input.sensitivity);
  check(sens1 > sens0 && Math.abs(sens2 - sens0) < 1e-6, `「,」「.」キーで視点の感度を変えられる（${sens0} → ${sens1} → ${sens2}）`);
  const yawA = await game(() => {
    const g = window.__bugArk;
    const y0 = g.rig.yaw;
    g.input.lookDX = 5000; // わざと異常に大きな値を入れる
    g.step(1 / 30);
    g.input.endFrame();
    return Math.abs(g.rig.yaw - y0);
  });
  check(yawA < 1.0, `異常に大きなマウス入力が来ても、視点が急に反対を向かない（1コマの回転 ${yawA.toFixed(2)}）`);

  // 移動しながら視点を回しつづけて、向きが急に飛ばないかを調べる（前後左右、左右どちら回しも）
  const turnJump = await game(() => {
    const g = window.__bugArk;
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    let worstCam = 0;
    let worstBody = 0;
    for (const key of ['KeyW', 'KeyS', 'KeyA', 'KeyD']) {
      for (const dir of [1, -1]) {
        g.input.keys.add(key);
        let camYaw = g.rig.yaw;
        let bodyYaw = g.player.yaw;
        for (let i = 0; i < 240; i++) {
          g.input.lookDX = 40 * dir;
          g.input.lookDY = Math.sin(i * 0.2) * 20;
          g.state.time += 1 / 60;
          g.step(1 / 60);
          g.input.endFrame();
          if (i > 20) {
            worstCam = Math.max(worstCam, Math.abs(wrap(g.rig.yaw - camYaw)));
            worstBody = Math.max(worstBody, Math.abs(wrap(g.player.yaw - bodyYaw)));
          }
          camYaw = g.rig.yaw;
          bodyYaw = g.player.yaw;
        }
        g.input.keys.delete(key);
      }
    }
    return { worstCam, worstBody };
  });
  check(turnJump.worstCam < 0.2 && turnJump.worstBody < 0.5, `移動しながら視点を回しても、向きが急に飛ばない（1コマの最大：視点 ${turnJump.worstCam.toFixed(2)}・体 ${turnJump.worstBody.toFixed(2)}）`);

  // ダンゴムシの特技：転がる
  await near(0, 2.4);
  await advance(3);
  await tap('KeyR');
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await until(() => {
    const b = window.__bugArk.bugs.list[0];
    return b.rolling && b.curl > 0.9 && b.speedNow > 11;
  }, null, 8);
  check(true, '乗ってShiftで、ダンゴムシが丸まって速く転がる');
  await shot('11-rolling');
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  await advance(30);
  await tap('KeyR');
  check(await game(() => !window.__bugArk.player.isMounted && !window.__bugArk.bugs.list[0].rolling), '降りると、転がるのをやめる');
  // この先の確認のじゃまにならないよう、待たせておく
  await game(() => window.__bugArk.bugs.list[0].setOrder('stay'));

  // クラフト（材料は確認用に直接わたす。拾う動作は上で確認ずみ）
  await game(() => {
    const inv = window.__bugArk.inventory;
    inv.add('twig', 2);
    inv.add('mushroom', 2);
    inv.add('leaf', 1);
    inv.add('pebble', 3);
    inv.add('berry', 3);
  });
  await tap('KeyC');
  check(await game(() => window.__bugArk.hud.craftOpen), 'Cキーで道具作りの画面が開く');
  await tap('Digit1');
  await tap('Digit2');
  await shot('12-craft');
  check(await game(() => {
    const inv = window.__bugArk.inventory;
    return inv.count('stick') === 1 && inv.count('sporeBag') === 1;
  }), '材料から、棒と胞子袋を作れる');
  await tap('KeyC');

  // カブトムシ：気絶 → 餌 → 仲間 → 飛ぶ
  const bi = await game(() => window.__bugArk.bugs.list.findIndex((b) => b.typeId === 'beetle'));
  check(await game(() => {
    const g = window.__bugArk;
    return g.bugs.list.filter((b) => b.typeId === 'beetle').every((b) => Math.hypot(b.pos.x + 40, b.pos.z + 36) > 20);
  }), 'カブトムシが、大きな木の根元のまわりにいる');
  await near(bi, 9);
  await lookAtBug(bi, 9, 0);
  await advance(3);
  await shot('13-beetle');
  await tap('Digit1');
  check(await game(() => window.__bugArk.tools.equipped === 'pebble'), '1キーで石を手に持てる');
  await tap('KeyQ');
  await until((i) => window.__bugArk.bugs.list[i].stun > 0.3, bi, 5);
  check(true, '石を投げると当たり、気絶ゲージがたまる');
  check(await game(() => window.__bugArk.state.hintedAngry), '起きている間に当てると、怒って突進してくる');
  await until(() => Math.hypot(window.__bugArk.player.knockX, window.__bugArk.player.knockZ) > 2, null, 8);
  check(true, 'ぶつかると、はじき飛ばされる');
  await advance(45);

  await tap('Digit2');
  await near(bi, 3.3);
  await advance(2);
  const stunA = await game((i) => window.__bugArk.bugs.list[i].stun, bi);
  await tap('KeyQ');
  await advance(4);
  const stunB = await game((i) => window.__bugArk.bugs.list[i].stun, bi);
  check(stunB > stunA + 0.2, `棒でたたくと、気絶ゲージがたまる（${stunA.toFixed(2)} → ${stunB.toFixed(2)}）`);

  await advance(20);
  await tap('Digit3');
  await near(bi, 8);
  await advance(2);
  await tap('KeyQ');
  await until((i) => window.__bugArk.bugs.list[i].isAsleep, bi, 6);
  check(true, '胞子袋の煙で、カブトムシが気絶する');
  await lookAtBug(bi, 9, 0.5);
  await advance(6);
  await shot('14-knocked-out');

  await near(bi, 3.2);
  await advance(3);
  for (let i = 0; i < 3; i++) {
    await tap('KeyF');
    await advance(40);
  }
  await until((i) => window.__bugArk.bugs.list[i].tamed, bi, 6);
  check(true, '眠っているうちに木の実を3回あげると、仲間になる');

  await near(bi, 3.2);
  await advance(3);
  await tap('KeyR');
  check(await game(() => window.__bugArk.player.isMounted), 'カブトムシの背中に乗れる');
  await page.keyboard.down('Space');
  await page.keyboard.down('KeyW');
  await until((i) => window.__bugArk.bugs.list[i].alt > 7, bi, 12);
  check(true, 'Spaceを押しつづけると、空を飛べる');
  await game(() => { window.__bugArk.rig.pitch = 0.45; });
  await advance(10);
  await shot('15-flying');
  await page.keyboard.up('Space');
  await page.keyboard.up('KeyW');
  await until((i) => window.__bugArk.bugs.list[i].alt < 0.1, bi, 15);
  await advance(10);
  await tap('KeyR');
  check(await game(() => !window.__bugArk.player.isMounted), '着地すると、降りられる');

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
