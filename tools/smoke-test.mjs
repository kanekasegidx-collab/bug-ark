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
const shotsFrom = Number(process.env.SHOTS_FROM || 0); // この番号より前の画面写真は省く（時間の節約）
const shot = async (name) => {
  if (!shotsDir || parseInt(name, 10) < shotsFrom) return;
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
  // ここから先は、確認側だけがゲームを進める。時刻と天気も勝手に変わらないようにして、毎回同じ条件で確かめる
  await game(() => {
    const g = window.__bugArk;
    g.state.manual = true;
    g.env.auto = false;
  });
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
    // 高さは地面に合わせる（空を飛んでいる虫の高さに置くと、小人が空中に出てしまう）
    g.player.pos.set(b.pos.x + ux * dist, g.world.heightAt(b.pos.x + ux * dist, b.pos.z + uz * dist), b.pos.z + uz * dist);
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
    return g.bugs.list.filter((b) => b.typeId === 'beetle').every((b) => {
      const d = Math.hypot(b.pos.x - g.world.tree.x, b.pos.z - g.world.tree.z);
      return d > 13 && d < 47; // 出現場所（22〜38）から、うろうろ歩く範囲まで
    });
  }), 'カブトムシが、大きな木の根元のまわりにいる');
  await near(bi, 9);
  await lookAtBug(bi, 9, 0);
  await advance(3);
  await shot('13-beetle');
  await tap('Digit1');
  check(await game(() => window.__bugArk.tools.equipped === 'pebble'), '1キーで石を手に持てる');
  await tap('KeyQ');
  try {
    await until((i) => window.__bugArk.bugs.list[i].stun > 0.3, bi, 5);
  } catch (err) {
    // うまくいかなかったときに原因を追えるよう、まわりの様子を書き出す
    console.log('  （参考）', JSON.stringify(await game((i) => {
      const g = window.__bugArk;
      const t = g.bugs.list[i];
      return {
        pebbles: g.inventory.count('pebble'),
        target: [t.pos.x.toFixed(1), t.pos.z.toFixed(1), t.stun.toFixed(2), t.state],
        player: [g.player.pos.x.toFixed(1), g.player.pos.z.toFixed(1), g.player.hp.toFixed(0)],
        near: g.bugs.list.filter((b) => b !== t && !b.dead && Math.hypot(b.pos.x - g.player.pos.x, b.pos.z - g.player.pos.z) < 20).map((b) => `${b.typeId}${b.tamed ? '(仲間)' : ''} ${b.pos.x.toFixed(1)},${b.pos.z.toFixed(1)} 高さ${b.alt.toFixed(1)} 気絶${b.stun.toFixed(2)}`),
      };
    }, bi)));
    throw err;
  }
  check(true, '石を投げると当たり、気絶ゲージがたまる');
  check(await game(() => window.__bugArk.state.hintedAngry), '起きている間に当てると、怒って突進してくる');
  // 突進が石やキノコにはばまれることがあるので、届かなければ、近くに立ってもう一度怒らせる
  let rammed = false;
  for (let attempt = 0; attempt < 3 && !rammed; attempt++) {
    try {
      await until(() => Math.hypot(window.__bugArk.player.knockX, window.__bugArk.player.knockZ) > 2, null, 5);
      rammed = true;
    } catch {
      await near(bi, 5);
      await game((i) => window.__bugArk.bugs.list[i].provoke(), bi);
    }
  }
  check(rammed, 'ぶつかると、はじき飛ばされる');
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
  // 木につかまってしまわないよう、木とは反対（マップの中心）のほうへ飛ぶ
  await game((i) => {
    const g = window.__bugArk;
    const b = g.bugs.list[i];
    g.rig.yaw = Math.atan2(b.pos.x, b.pos.z);
  }, bi);
  await page.keyboard.down('Space');
  await page.keyboard.down('KeyW');
  await until((i) => window.__bugArk.bugs.list[i].alt > 7, bi, 12);
  check(true, 'Spaceを押しつづけると、空を飛べる');
  await game(() => { window.__bugArk.rig.pitch = 0.45; });
  await advance(10);
  await shot('15-flying');
  await page.keyboard.up('Space');
  await page.keyboard.up('KeyW');
  await page.keyboard.down('ShiftLeft'); // 急いで降りる
  await until((i) => window.__bugArk.bugs.list[i].alt < 0.1, bi, 30);
  await page.keyboard.up('ShiftLeft');
  await advance(10);
  await tap('KeyR');
  check(await game(() => !window.__bugArk.player.isMounted), '着地すると、降りられる');

  // ======== ここから、ためし版3で足した機能の確認 ========
  /** 小人を、ある場所から dist だけ手前（マップの中心側）に置いて、その場所のほうを向かせる */
  const faceSpot = (x, z, dist) => game(({ x, z, dist }) => {
    const g = window.__bugArk;
    const len = Math.hypot(x, z) || 1;
    const ux = -x / len;
    const uz = -z / len;
    g.player.pos.set(x + ux * dist, 0, z + uz * dist);
    g.player.pos.y = g.world.heightAt(g.player.pos.x, g.player.pos.z);
    g.player.knockX = g.player.knockZ = 0;
    g.rig.yaw = Math.atan2(ux, uz);
    g.rig.focus.copy(g.player.pos);
  }, { x, z, dist });
  await game((i) => window.__bugArk.bugs.list[i].setOrder('stay'), bi);

  // 素手で木を殴ると、枝が取れる
  const tree = await game(() => ({ x: window.__bugArk.world.tree.x, z: window.__bugArk.world.tree.z, r: window.__bugArk.world.tree.r }));
  await tap('Digit2');
  const eq1 = await game(() => window.__bugArk.tools.equipped);
  await tap('Digit2'); // もう一度押して、素手にもどす
  const eq2 = await game(() => window.__bugArk.tools.equipped);
  check(eq1 === 'stick' && eq2 === null, '同じ数字キーをもう一度押すと、道具をしまえる');
  await faceSpot(tree.x, tree.z, tree.r + 1.4);
  await advance(3);
  const twig0 = await game(() => window.__bugArk.inventory.count('twig'));
  for (let i = 0; i < 4; i++) {
    await tap('KeyQ');
    await advance(16);
  }
  const twig1 = await game(() => window.__bugArk.inventory.count('twig'));
  check(twig1 >= twig0 + 2, `素手で木を殴ると、枝が取れる（${twig0} → ${twig1}）`);

  // キノコを殴る → 取れる → 倒れて消える
  const mi = await game(() => window.__bugArk.harvest.nodes.findIndex((n) => n.type === 'mushroom'));
  const mush = await game((i) => {
    const n = window.__bugArk.harvest.nodes[i];
    return { x: n.x, z: n.z, r: n.r };
  }, mi);
  await faceSpot(mush.x, mush.z, mush.r + 1.0);
  await advance(3);
  const mc0 = await game(() => window.__bugArk.inventory.count('mushroom'));
  for (let i = 0; i < 6; i++) {
    await tap('KeyQ');
    await advance(16);
    if (i === 2) await shot('16-punch-mushroom');
  }
  const mc1 = await game(() => window.__bugArk.inventory.count('mushroom'));
  check(mc1 >= mc0 + 3, `キノコを殴ると、キノコが取れる（${mc0} → ${mc1}）`);
  check(await game((i) => window.__bugArk.harvest.nodes[i].state !== 'up', mi), '殴り続けると、キノコが倒れる');
  await until((i) => window.__bugArk.harvest.nodes[i].state === 'gone', mi, 6);
  check(await game((i) => {
    const g = window.__bugArk;
    const n = g.harvest.nodes[i];
    return !n.mesh.visible && !g.world.colliders.includes(n.collider);
  }, mi), '倒れたキノコは消えて、通り抜けられるようになる');

  // ダンゴムシの転がり攻撃
  const b2 = await game((skip) => window.__bugArk.bugs.list.findIndex((b, i) => b.typeId === 'beetle' && i !== skip), bi);
  const placeMount = (rider, target, dist) => game(({ rider, target, dist }) => {
    const g = window.__bugArk;
    const m = g.bugs.list[rider];
    const t = g.bugs.list[target];
    const len = Math.hypot(t.pos.x, t.pos.z) || 1;
    const ux = -t.pos.x / len;
    const uz = -t.pos.z / len;
    m.pos.x = t.pos.x + ux * dist;
    m.pos.z = t.pos.z + uz * dist;
    m.yaw = Math.atan2(-ux, -uz);
    m.speedNow = 0;
    g.rig.yaw = Math.atan2(ux, uz);
  }, { rider, target, dist });
  await near(0, 2.4);
  await advance(3);
  await tap('KeyR');
  await placeMount(0, b2, 11);
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await until((i) => window.__bugArk.bugs.list[i].stun >= 0.39, b2, 8);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  check(true, 'ダンゴムシで転がってぶつかると、相手の気絶ゲージがたまる');
  await advance(30);
  await tap('KeyR');
  await game(() => window.__bugArk.bugs.list[0].setOrder('stay'));

  // カブトムシのツノ攻撃
  await near(bi, 3.2);
  await advance(3);
  await tap('KeyR');
  await placeMount(bi, b2, 6);
  await advance(3);
  const hornA = await game((i) => window.__bugArk.bugs.list[i].stun, b2);
  await tap('KeyQ');
  await advance(4);
  await shot('17-horn');
  const hornB = await game((i) => window.__bugArk.bugs.list[i].stun, b2);
  check(hornB > hornA + 0.4, `カブトムシのツノでつき上げると、相手の気絶ゲージがたまる（${hornA.toFixed(2)} → ${hornB.toFixed(2)}）`);

  // 高く飛ぶ → 木につかまる
  await game((i) => {
    const g = window.__bugArk;
    const b = g.bugs.list[i];
    const t = g.world.tree;
    const len = Math.hypot(t.x, t.z);
    b.pos.x = t.x - (t.x / len) * (t.r + 14);
    b.pos.z = t.z - (t.z / len) * (t.r + 14);
    g.rig.yaw = Math.atan2(-t.x / len, -t.z / len); // 木のほうを向く
  }, bi);
  await page.keyboard.down('Space');
  await until((i) => window.__bugArk.bugs.list[i].alt > 30, bi, 12);
  check(true, '前より高く飛べる（高さ30以上）');
  await game(() => { window.__bugArk.rig.pitch = 0.5; });
  await advance(6);
  await shot('18-high');
  await page.keyboard.down('KeyW');
  await until((i) => !!window.__bugArk.bugs.list[i].cling, bi, 10);
  await page.keyboard.up('Space');
  check(true, '飛びながら木に向かうと、幹につかまる');
  const cl0 = await game((i) => ({ ...window.__bugArk.bugs.list[i].cling }), bi);
  await until(({ i, y }) => window.__bugArk.bugs.list[i].cling.y > y + 3, { i: bi, y: cl0.y }, 5);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyD');
  await until(({ i, a }) => Math.abs(window.__bugArk.bugs.list[i].cling.a - a) > 0.15, { i: bi, a: cl0.a }, 6);
  await page.keyboard.up('KeyD');
  check(true, '幹の上を、W・Sで上下、A・Dで横に歩ける');
  check(await game((i) => {
    const g = window.__bugArk;
    const b = g.bugs.list[i];
    const d = Math.hypot(b.pos.x - g.world.tree.x, b.pos.z - g.world.tree.z);
    return d > 10.5 && d < 16.5;
  }, bi), 'つかまっている間、体は幹の表面にある');
  await game(() => { window.__bugArk.rig.pitch = 0.25; window.__bugArk.rig.autoYaw = null; });
  await advance(20);
  await shot('19-cling');
  await tap('Space');
  check(await game((i) => !window.__bugArk.bugs.list[i].cling && window.__bugArk.bugs.list[i].alt > 5, bi), 'Spaceで幹から飛び立てる');
  await page.keyboard.down('ShiftLeft');
  await until((i) => window.__bugArk.bugs.list[i].alt < 0.1, bi, 15);
  await page.keyboard.up('ShiftLeft');
  check(true, 'Shiftで急いで降りられる');
  await advance(10);

  // 歩いて木に向かっても、幹につかまれる（根っこやキノコのない場所を探して試す）
  const groundSpot = await game((i) => {
    const g = window.__bugArk;
    const b = g.bugs.list[i];
    const t = g.world.tree;
    const reach = t.r + 0.3 + b.def.radius * 0.85 + 0.2;
    for (let a = 0; a < Math.PI * 2; a += 0.15) {
      const x = t.x + Math.sin(a) * reach;
      const z = t.z + Math.cos(a) * reach;
      if (Math.hypot(x, z) > 56) continue;
      if (g.world.colliders.some((c) => c.r < 10 && Math.hypot(c.x - x, c.z - z) < c.r + b.def.radius + 0.4)) continue;
      b.pos.x = x;
      b.pos.z = z;
      b.yaw = Math.atan2(-Math.sin(a), -Math.cos(a));
      b.speedNow = 0;
      g.rig.yaw = Math.atan2(Math.sin(a), Math.cos(a)); // カメラは幹の外から、幹のほうを見る
      return true;
    }
    return false;
  }, bi);
  check(groundSpot, '幹のそばに、歩いて近づける場所がある');
  await page.keyboard.down('KeyW');
  await until((i) => !!window.__bugArk.bugs.list[i].cling, bi, 4);
  check(true, '歩いて木に向かって押しつづけても、幹につかまる');
  await until((i) => window.__bugArk.bugs.list[i].cling && window.__bugArk.bugs.list[i].cling.y > 12, bi, 6);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyS');
  await until((i) => !window.__bugArk.bugs.list[i].cling && window.__bugArk.bugs.list[i].alt < 0.1, bi, 10);
  await page.keyboard.up('KeyS');
  check(true, 'Sで根元まで降りると、地面に立つ');
  await advance(10);
  await tap('KeyR');
  await game((i) => window.__bugArk.bugs.list[i].setOrder('stay'), bi);

  // 建築
  await game(() => {
    const g = window.__bugArk;
    g.inventory.add('twig', 6);
    g.inventory.add('leaf', 8);
    g.player.pos.set(0, g.world.heightAt(0, 0), 0);
    g.rig.yaw = 0.6;
    g.rig.pitch = 0.4;
    g.rig.focus.copy(g.player.pos);
  });
  await advance(3);
  await tap('KeyB');
  check(await game(() => window.__bugArk.builder.active && !window.__bugArk.hud.el.build.hidden), 'Bキーで建築の一覧が出る');
  const col0 = await game(() => window.__bugArk.world.colliders.length);
  const tw0 = await game(() => window.__bugArk.inventory.count('twig'));
  await tap('KeyQ');
  check(await game(({ col0, tw0 }) => {
    const g = window.__bugArk;
    return g.builder.placed.length === 1 && g.world.colliders.length === col0 + 3 && g.inventory.count('twig') === tw0 - 2;
  }, { col0, tw0 }), '柵を置ける（材料がへり、通り抜けできなくなる）');
  await tap('Digit2');
  await game(() => { window.__bugArk.rig.yaw += 1.6; });
  await advance(3);
  await tap('KeyQ');
  await tap('Digit4');
  await game(() => { window.__bugArk.rig.yaw += 1.6; });
  await advance(3);
  await tap('KeyQ');
  check(await game(() => window.__bugArk.builder.placed.map((p) => p.id).join(',') === 'fence,roof,flag'), '屋根と旗も置ける');
  await game(() => { window.__bugArk.rig.yaw -= 1.6; window.__bugArk.rig.dist = window.__bugArk.rig.distTarget = 11; });
  await advance(10);
  await shot('20-build');
  await game(() => {
    const g = window.__bugArk;
    const f = g.builder.placed[0];
    g.player.pos.x = f.x + 1.2;
    g.player.pos.z = f.z + 1.2;
  });
  await advance(3);
  await tap('KeyV');
  check(await game((tw0) => {
    const g = window.__bugArk;
    return g.builder.placed.length === 2 && g.inventory.count('twig') === tw0 - 2 - 1;
  }, tw0), 'Vキーでこわすと、材料がもどる');
  await tap('KeyB');
  await game(() => {
    const g = window.__bugArk;
    g.player.pos.set(-12, g.world.heightAt(-12, 18), 18);
  });
  await advance(4);
  check(await game(() => {
    const g = window.__bugArk;
    const flag = g.builder.placed.find((p) => p.id === 'flag');
    const rec = g.hud.flagEls.get(flag);
    return !g.builder.active && rec && !rec.el.hidden;
  }), '離れても、旗の目印が画面に出る');

  // ======== ここから、ためし版4で足した機能の確認 ========
  const idx = (type, n = 0) => game(({ type, n }) => {
    let k = 0;
    return window.__bugArk.bugs.list.findIndex((b) => b.typeId === type && k++ === n);
  }, { type, n });
  const bugInfo = (i) => game((i) => {
    const g = window.__bugArk;
    const b = g.bugs.list[i];
    return { tamed: b.tamed, alt: b.alt, trap: b.trapTimer, dead: b.dead, hp: b.hp, state: b.state, d: Math.hypot(b.pos.x - g.player.pos.x, b.pos.z - g.player.pos.z) };
  }, i);

  // 罠方式：バッタ
  const gi = await idx('grasshopper');
  await game(() => {
    const inv = window.__bugArk.inventory;
    inv.add('leaf', 6);
    inv.add('twig', 2);
    inv.add('stick', 1);
  });
  await tap('KeyC');
  await tap('Digit3');
  await tap('KeyC');
  check(await game(() => window.__bugArk.inventory.count('trap') === 1), '材料から、草の罠を作れる');
  await near(gi, 5);
  await advance(30);
  check((await bugInfo(gi)).d > 7 && await game(() => window.__bugArk.state.hintedFled), 'バッタは、近づくと逃げる');
  await advance(60);
  await near(gi, 10.5);
  await advance(2);
  await tap('Digit4');
  await tap('KeyQ');
  check(await game(() => window.__bugArk.pickups.list.some((it) => it.id === 'trap') && window.__bugArk.inventory.count('trap') === 0), '4キーで罠を持ち、Qでしかけられる');
  await near(gi, 26);
  await until((i) => window.__bugArk.bugs.list[i].trapTimer > 0, gi, 30);
  check(true, 'はなれて待つと、バッタが罠にかかる');
  await near(gi, 2.7);
  await advance(3);
  await lookAtBug(gi, 6, 0.5);
  await advance(3);
  await shot('21-trapped');
  for (let i = 0; i < 3; i++) {
    await tap('KeyF');
    await advance(40);
  }
  await until((i) => window.__bugArk.bugs.list[i].tamed, gi, 6);
  check(await game(() => !window.__bugArk.pickups.list.some((it) => it.id === 'trap')), '罠にかかっている間に葉っぱを3回あげると、仲間になる');
  await near(gi, 2.7);
  await advance(3);
  await tap('KeyR');
  await tap('Space');
  await until((i) => window.__bugArk.bugs.list[i].alt > 6, gi, 4);
  check(true, 'バッタに乗ってSpaceで、大ジャンプできる');
  await until((i) => window.__bugArk.bugs.list[i].alt === 0, gi, 6);
  await advance(5);
  await tap('KeyR');
  check(await game(() => !window.__bugArk.player.isMounted), '着地すると、バッタから降りられる');
  await game((i) => window.__bugArk.bugs.list[i].setOrder('stay'), gi);

  // 根気方式：チョウ
  const fi = await idx('butterfly');
  await near(fi, 5.5);
  await until((i) => window.__bugArk.bugs.list[i].trust > 0.3, fi, 8);
  check(true, 'チョウの近くでじっとしていると、信頼がたまっていく');
  await until((i) => window.__bugArk.bugs.list[i].tamed, fi, 14);
  check(true, 'じっと待ちつづけると、チョウが仲間になる');
  await near(fi, 2.4);
  await advance(3);
  await tap('KeyR');
  check(await game(() => window.__bugArk.player.isMounted), 'チョウの背中に乗れる');
  await page.keyboard.down('Space');
  await until((i) => window.__bugArk.bugs.list[i].alt > 5, fi, 6);
  await page.keyboard.up('Space');
  await advance(60);
  const hoverAlt = (await bugInfo(fi)).alt;
  check(hoverAlt > 5, `チョウは、キーをはなしても落ちずに浮いている（高さ ${hoverAlt.toFixed(1)}）`);
  await game(() => { window.__bugArk.rig.pitch = 0.2; });
  await advance(5);
  await shot('22-butterfly');
  await page.keyboard.down('ShiftLeft');
  await until((i) => window.__bugArk.bugs.list[i].alt < 0.1, fi, 10);
  await page.keyboard.up('ShiftLeft');
  await advance(10);
  await tap('KeyR');
  await game((i) => window.__bugArk.bugs.list[i].setOrder('stay'), fi);

  // 敵：アリ
  const ai = await idx('ant');
  await game(() => { window.__bugArk.player.hp = 100; });
  await near(ai, 5);
  await until(() => window.__bugArk.player.hp < 100, null, 10);
  check(true, 'アリに見つかると、かみつかれて体力がへる');
  await lookAtBug(ai, 7, 0.4);
  await advance(2);
  await shot('23-ants');
  await game(() => {
    const g = window.__bugArk;
    if (g.tools.equipped !== 'stick') g.tools.select('stick', g.inventory);
  });
  for (let n = 0; n < 16; n++) {
    if (await game(() => window.__bugArk.bugs.list.some((b) => b.typeId === 'ant' && b.dead))) break;
    await game(() => {
      const g = window.__bugArk;
      g.player.hp = 100;
      // いちばん近いアリのほうを向く
      let best = null;
      let bestD = Infinity;
      for (const b of g.bugs.list) {
        if (b.typeId !== 'ant' || b.dead) continue;
        const d = Math.hypot(b.pos.x - g.player.pos.x, b.pos.z - g.player.pos.z);
        if (d < bestD) { bestD = d; best = b; }
      }
      if (best) g.rig.yaw = Math.atan2(-(best.pos.x - g.player.pos.x), -(best.pos.z - g.player.pos.z));
    });
    await tap('KeyQ');
    await advance(18);
  }
  check(await game(() => window.__bugArk.bugs.list.some((b) => b.typeId === 'ant' && b.dead)), 'アリは、棒でたたくと倒せる');
  await game(() => { const g = window.__bugArk; g.inventory.add('berry', 1); g.player.hp = 40; });
  await tap('KeyX');
  check(await game(() => window.__bugArk.player.hp > 60), 'Xキーで木の実を食べると、体力が回復する');
  await game(() => { window.__bugArk.player.hp = 1; });
  await until(() => {
    const g = window.__bugArk;
    const bed = [...g.builder.placed].reverse().find((it) => it.id === 'bed');
    const hx = bed ? bed.x : 0;
    const hz = bed ? bed.z : 0;
    return g.player.hp === g.player.maxHp && Math.hypot(g.player.pos.x - hx, g.player.pos.z - hz) < 4;
  }, null, 15);
  check(true, 'たおれると、寝床（なければ最初の場所）で元気になって目をさます');

  // カマキリ：ツノで戦える
  const mi2 = await idx('mantis');
  await near(bi, 3.2);
  await advance(3);
  await game((i) => window.__bugArk.bugs.list[i].setOrder('follow'), bi);
  await tap('KeyR');
  await placeMount(bi, mi2, 6);
  await advance(3);
  const mhp0 = (await bugInfo(mi2)).hp;
  await tap('KeyQ');
  await advance(6);
  await shot('24-mantis');
  check((await bugInfo(mi2)).hp < mhp0, `カブトムシのツノで、カマキリにダメージを与えられる（${mhp0} → ${(await bugInfo(mi2)).hp}）`);
  await placeMount(bi, 0, 6);
  await advance(40);
  await tap('KeyR');

  // ======== ここから、ためし版5で足した機能の確認 ========
  /** 確認のじゃまにならないよう、小人がダメージを受けないようにする／元にもどす */
  const shield = (on) => game((on) => {
    const p = window.__bugArk.player;
    if (on && !p.realHurt) {
      p.realHurt = p.hurt;
      p.hurt = () => {};
    } else if (!on && p.realHurt) {
      p.hurt = p.realHurt;
      p.realHurt = null;
    }
    p.hp = p.maxHp;
  }, on);
  /** 仲間の虫を、小人のすぐそばに呼ぶ */
  const bring = (i) => game((i) => {
    const g = window.__bugArk;
    const b = g.bugs.list[i];
    b.setOrder('follow');
    b.foe = null;
    b.pos.x = g.player.pos.x + 2.5;
    b.pos.z = g.player.pos.z + 2.5;
  }, i);

  // 仲間が自分で戦う：号令
  await shield(true);
  await near(await idx('spider'), 20);
  await bring(bi);
  await advance(3);
  await tap('KeyY');
  // クモは2匹いて、号令は「正面にいちばん近い敵」に向かう。どちらに向かったかを調べて、その先の確認に使う
  const si = await game((bi) => {
    const g = window.__bugArk;
    const foe = g.bugs.list[bi].foe;
    return foe && foe.typeId === 'spider' ? g.bugs.list.indexOf(foe) : -1;
  }, bi);
  check(si >= 0, 'Yキーの号令で、仲間が敵に向かう');
  await until((i) => window.__bugArk.bugs.list[i].hp < window.__bugArk.bugs.list[i].def.hostile.hp, si, 20);
  check(true, '仲間のカブトムシが、自分で敵を攻撃する');
  await lookAtBug(si, 9, 0.4);
  await advance(3);
  await shot('25-ally-fight');
  await until((i) => window.__bugArk.bugs.list[i].dead, si, 30);
  check(true, '仲間だけで、敵を倒しきれる');
  await game((i) => window.__bugArk.bugs.list[i].setOrder('stay'), bi);

  // 小人がおそわれると、近くの仲間が自分から助けに入る
  const ai2 = await game(() => window.__bugArk.bugs.list.findIndex((b) => b.typeId === 'ant' && !b.dead));
  await near(ai2, 7);
  await bring(0);
  await until(() => !!window.__bugArk.bugs.list[0].foe, null, 12);
  check(true, '小人がおそわれると、近くの仲間が自分から助けに入る');
  await game(() => window.__bugArk.bugs.list[0].setOrder('stay'));
  await shield(false);

  // カタツムリ：葉っぱで仲間にして、殻にこもる
  const ni = await idx('snail');
  await game(() => window.__bugArk.inventory.add('leaf', 4));
  await near(ni, 2.6);
  await advance(10);
  for (let i = 0; i < 4; i++) {
    await until((i) => !window.__bugArk.bugs.list[i].isEating && !window.__bugArk.bugs.list[i].isCurled, ni, 12);
    await near(ni, 2.6);
    await advance(3);
    await tap('KeyF');
  }
  await until((i) => window.__bugArk.bugs.list[i].tamed, ni, 8);
  check(true, 'カタツムリは、葉っぱを4回あげると仲間になる');
  await near(ni, 2.6);
  await advance(3);
  await tap('KeyR');
  await page.keyboard.down('ShiftLeft');
  await until((i) => window.__bugArk.bugs.list[i].shelled && window.__bugArk.bugs.list[i].curl > 0.8, ni, 4);
  const hpKept = await game(() => {
    const p = window.__bugArk.player;
    const before = p.hp;
    p.sinceHurt = 5;
    p.hurt(30, 1, 0);
    return p.hp === before;
  });
  check(hpKept, 'カタツムリに乗ってShiftで殻にこもると、攻撃を受けない');
  await shot('26-snail');
  await page.keyboard.up('ShiftLeft');
  await advance(10);
  await tap('KeyR');
  await game((i) => window.__bugArk.bugs.list[i].setOrder('stay'), ni);

  // 昼と夜：ホタルは夜にだけ出る
  const ffi = await idx('firefly');
  check(await game((i) => window.__bugArk.bugs.list[i].dead && !window.__bugArk.env.isNight, ffi), '昼の間、ホタルはかくれている');
  await game(() => { window.__bugArk.env.clock = 21; });
  await advance(5);
  check(await game((i) => !window.__bugArk.bugs.list[i].dead && window.__bugArk.env.dark > 0.9 && document.getElementById('clock').textContent.includes('夜'), ffi), '夜になると暗くなり、ホタルが出てくる');
  await near(ffi, 5.5);
  await until((i) => window.__bugArk.bugs.list[i].tamed, ffi, 14);
  check(true, 'ホタルも、近くでじっと待つと仲間になる');
  await lookAtBug(ffi, 7, 0.5);
  await advance(45);
  check(await game(() => window.__bugArk.bugs.glow.intensity > 5), '仲間のホタルが、夜にまわりを照らす');
  await shot('27-night');
  await game(() => { window.__bugArk.env.clock = 10; });
  await advance(5);
  check(await game((i) => !window.__bugArk.bugs.list[i].dead, ffi), '仲間のホタルは、昼になってもいなくならない');
  await game((i) => window.__bugArk.bugs.list[i].setOrder('stay'), ffi);

  // 雨：アリは巣にこもる
  await game(() => window.__bugArk.env.setRain(true));
  await advance(240);
  check(await game(() => window.__bugArk.env.rain > 0.9 && document.getElementById('clock').textContent.includes('雨')), '雨が降る（空が暗くなり、表示も「雨」になる）');
  await near(ai2, 5);
  await advance(60);
  check(await game(() => !window.__bugArk.bugs.list.some((b) => b.typeId === 'ant' && !b.dead && b.state === 'chase')), '雨の間、アリはおそってこない');
  await shot('28-rain');
  await game(() => window.__bugArk.env.setRain(false));
  await advance(240);

  // スズメバチ：高い所を飛び、飛んでいる小人をおそう
  const hi = await idx('hornet');
  await near(hi, 2);
  await advance(60);
  check(await game((i) => window.__bugArk.bugs.list[i].alt > 10 && window.__bugArk.bugs.list[i].state !== 'chase', hi), 'スズメバチは高い所を飛んでいて、地面を歩く小人には気づかない');
  await shield(true);
  await near(bi, 3.2);
  await advance(3);
  await tap('KeyR');
  await placeMount(bi, hi, 5);
  await game((i) => { window.__bugArk.bugs.list[i].alt = 15; }, bi);
  await page.keyboard.down('Space');
  await until((i) => window.__bugArk.bugs.list[i].state === 'chase', hi, 8);
  check(true, '飛んでいると、スズメバチがおそってくる');
  await page.keyboard.up('Space');
  await placeMount(bi, 0, 6);
  await until((i) => window.__bugArk.bugs.list[i].alt < 0.1, bi, 30);
  await advance(10);
  await tap('KeyR');
  await game((i) => window.__bugArk.bugs.list[i].setOrder('stay'), bi);
  await shield(false);

  // タッチ操作
  await game(() => {
    const g = window.__bugArk;
    g.player.pos.set(2, 0, 2);
    g.player.hp = 100;
  });
  await advance(5);
  const touchOk = await game(() => {
    const canvas = document.getElementById('view');
    if (typeof Touch === 'undefined' || typeof TouchEvent === 'undefined') return 'unsupported';
    const fire = (type, x, y) => {
      const t = new Touch({ identifier: 7, target: canvas, clientX: x, clientY: y });
      const list = type === 'touchend' ? [] : [t];
      const ev = new TouchEvent(type, { changedTouches: [t], touches: list, targetTouches: list, bubbles: true, cancelable: true });
      canvas.dispatchEvent(ev);
    };
    window.__fireTouch = fire;
    fire('touchstart', 150, 500);
    fire('touchmove', 150, 430);
    const g = window.__bugArk;
    return g.input.isTouch && g.input.down('KeyW') && !document.getElementById('touch').hidden;
  });
  if (touchOk === 'unsupported') {
    check(true, '（この確認用ブラウザはタッチの再現に未対応のため、移動スティックの確認は省略）');
  } else {
    check(touchOk === true, '画面の左側をさわって上にずらすと、前進の入力になり、タッチ用のボタンが出る');
    const p0 = await game(() => ({ x: window.__bugArk.player.pos.x, z: window.__bugArk.player.pos.z }));
    await advance(30);
    const p1 = await game(() => ({ x: window.__bugArk.player.pos.x, z: window.__bugArk.player.pos.z }));
    check(Math.hypot(p1.x - p0.x, p1.z - p0.z) > 2, '移動スティックで歩ける');
    await shot('29-touch');
    await game(() => window.__fireTouch('touchend', 150, 430));
    check(await game(() => !window.__bugArk.input.down('KeyW')), '指をはなすと止まる');
  }
  await game(() => {
    const btn = document.querySelector('#touch button[data-hold="Space"]');
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
  });
  await advance(4);
  const jumped = await game(() => !window.__bugArk.player.onGround);
  await game(() => {
    const btn = document.querySelector('#touch button[data-hold="Space"]');
    btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
  });
  check(jumped, '画面の「ジャンプ」ボタンで跳べる');
  await advance(40);
  await game(() => {
    const g = window.__bugArk;
    const it = g.pickups.list.find((p) => !p.taken && !p.locked);
    g.player.pos.set(it.x + 0.8, it.y, it.z);
    window.__countBefore = g.inventory.count(it.id);
    window.__pickId = it.id;
  });
  await advance(4);
  const tapped = await game(() => {
    const el = [...document.querySelectorAll('#prompts .prompt')].find((d) => d.textContent.includes('拾う'));
    if (!el) return false;
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    return true;
  });
  await advance(3);
  check(tapped && await game(() => window.__bugArk.inventory.count(window.__pickId) === window.__countBefore + 1), '画面の案内（「拾う」など）を押しても、同じ操作ができる');

  // 保存：開き直しても、仲間・持ち物・建てた物が残る
  const snap = await game(() => {
    const g = window.__bugArk;
    g.save();
    return { tamed: g.bugs.list.filter((b) => b.tamed).length, built: g.builder.placed.length, twig: g.inventory.count('twig'), leaf: g.inventory.count('leaf') };
  });
  check(snap.tamed >= 4 && snap.built >= 1, `保存される内容がある（仲間 ${snap.tamed}・建てた物 ${snap.built}）`);
  await page.reload();
  await page.waitForFunction(() => !!window.__bugArk, null, { timeout: 60000 });
  await setRendering(false);
  const back = await game(() => {
    const g = window.__bugArk;
    return { tamed: g.bugs.list.filter((b) => b.tamed).length, built: g.builder.placed.length, twig: g.inventory.count('twig'), leaf: g.inventory.count('leaf'), note: document.getElementById('overlay-note').textContent };
  });
  check(back.tamed === snap.tamed && back.built === snap.built && back.twig === snap.twig && back.leaf === snap.leaf, `ページを開き直しても、仲間・持ち物・建てた物が残っている（仲間 ${back.tamed}・建てた物 ${back.built}）`);
  check(back.note.includes('つづき'), 'はじめる画面に「前回のつづきから」と出る');
  await page.click('#start-btn');
  await page.waitForFunction(() => window.__bugArk.state.running, null, { timeout: 30000 });
  await advance(10);
  check(true, 'つづきから遊べる');
  await game(() => { window.__bugArk.input.releaseLock(); });
  await page.waitForFunction(() => !window.__bugArk.state.running || window.__bugArk.input.dragMode, null, { timeout: 10000 });
  await game(() => {
    const g = window.__bugArk;
    if (g.state.running) g.input.onUnlock();
  });
  await page.click('#reset-btn');
  await page.click('#reset-btn');
  await page.waitForFunction(() => !!window.__bugArk && window.__bugArk.bugs.list.every((b) => !b.tamed) && window.__bugArk.builder.placed.length === 0, null, { timeout: 60000 });
  check(true, '「記録を消して、最初からやり直す」を2回押すと、最初にもどる');

  check(errors.length === 0, `エラーが出ていない${errors.length ? `：${errors.slice(0, 3).join(' / ')}` : ''}`);
} catch (err) {
  failures.push(String(err));
  console.log(' NG   途中で止まりました:', String(err).split('\n')[0]);
  if (errors.length) console.log('      ブラウザのエラー:', errors.slice(0, 5).join(' / '));
  // 原因を追えるよう、止まったときの様子を書き出す
  const dump = await game(() => {
    const g = window.__bugArk;
    const m = g.player.mount;
    return {
      小人: [g.player.pos.x.toFixed(1), g.player.pos.z.toFixed(1), `体力${g.player.hp.toFixed(0)}`],
      乗っている虫: m ? `${m.typeId} 高さ${m.alt.toFixed(2)} 速さ${m.altVel.toFixed(2)} 指示${m.order}` : 'なし',
      案内: document.getElementById('prompts').textContent,
      お知らせ: document.getElementById('toasts').textContent,
      時間帯: document.getElementById('clock').textContent,
      押されているキー: [...g.input.keys, ...g.input.held].join(','),
      仲間: g.bugs.list.filter((b) => b.tamed).map((b) => `${b.typeId}(${b.order}) ${b.pos.x.toFixed(0)},${b.pos.z.toFixed(0)}`).join(' / '),
    };
  }).catch(() => null);
  if (dump) console.log('      そのときの様子:', JSON.stringify(dump));
  await shot('99-failure').catch(() => {});
} finally {
  await browser.close();
  server.close();
}

console.log(failures.length ? `\n${failures.length}件の問題があります` : '\nすべて確認できました');
process.exit(failures.length ? 1 : 0);
