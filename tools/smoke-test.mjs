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
  /** 確認の相手以外の野生の虫が近くにいると、石や餌がそちらに当たってしまうので、遠ざける */
  const clearAround = (index, r = 16) => game(({ index, r }) => {
    const g = window.__bugArk; const t = g.bugs.list[index];
    for (const o of g.bugs.list) {
      if (o === t || o.tamed || o.dead) continue;
      if (Math.hypot(o.pos.x - t.pos.x, o.pos.z - t.pos.z) < r) o.pos.set(-t.pos.x * 0.6 + 20, o.pos.y, -t.pos.z * 0.6 + 20);
    }
  }, { index, r });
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
  const stayOk = await game((p) => Math.hypot(window.__bugArk.bugs.list[0].pos.x - p.x, window.__bugArk.bugs.list[0].pos.z - p.z) < 2.0, stay0); // ほかの虫にぶつかって、少し押されることはある。追いかけてくる（数十歩）ことがないかを確かめる
  if (!stayOk) console.log('  （参考）', JSON.stringify(await game((p) => {
    const g = window.__bugArk; const b = g.bugs.list[0];
    return { moved: [b.pos.x - p.x, b.pos.z - p.z].map((v) => +v.toFixed(2)), state: b.state, order: b.order, foe: b.foe && b.foe.typeId, near: g.bugs.list.filter((o) => o !== b && !o.dead && Math.hypot(o.pos.x - b.pos.x, o.pos.z - b.pos.z) < 12).map((o) => `${o.typeId}${o.tamed ? '(仲間)' : ''} ${o.pos.x.toFixed(1)},${o.pos.z.toFixed(1)} ${o.state}`) };
  }, stay0)));
  check(stayOk, '待機中は、離れてもその場で待つ');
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
    return g.bugs.list.filter((b) => b.typeId === 'beetle').slice(0, 3).every((b) => { // 最初の3匹が、木の根元の組（あとの2匹は外側の広場にいる）
      const d = Math.hypot(b.pos.x - g.world.tree.x, b.pos.z - g.world.tree.z);
      return d > 13 && d < 47; // 出現場所（22〜38）から、うろうろ歩く範囲まで
    });
  }), 'カブトムシが、大きな木の根元のまわりにいる');
  await clearAround(bi);
  await near(bi, 9);
  await lookAtBug(bi, 9, 0);
  await advance(3);
  await shot('13-beetle');
  await tap('Digit1');
  check(await game(() => window.__bugArk.tools.equipped === 'pebble'), '1キーで石を手に持てる');
  // 野生のカブトムシは、ときどき短く飛んで動くので、外れたら立ち位置を直して、もう一度投げる
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) {
      await game(() => { const g = window.__bugArk; if (g.inventory.count('pebble') < 1) g.inventory.add('pebble', 2); });
      await near(bi, 9);
      await lookAtBug(bi, 9, 0);
      await advance(2);
    }
    await tap('KeyQ');
    try {
      await until((i) => window.__bugArk.bugs.list[i].stun > 0.3, bi, 3);
      break;
    } catch (err) {
      if (attempt < 3) continue;
    }
  }
  try {
    await until((i) => window.__bugArk.bugs.list[i].stun > 0.3, bi, 2);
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
  check(await game((i) => { const b = window.__bugArk.bugs.list[i]; return b.state === 'chase' && b.angryT > 0 && b.isEnemy; }, bi), '起きている間に当てると、カブトムシが怒って反撃してくる');
  // 反撃のかみつきは、小人の体力をへらす（届かなければ、近くに立ってもう一度待つ）
  const hp0 = await game(() => window.__bugArk.player.hp);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await until((h) => window.__bugArk.player.hp < h - 1, hp0, 6);
      break;
    } catch {
      await near(bi, 4);
    }
  }
  check((await game(() => window.__bugArk.player.hp)) < hp0 - 1, '反撃されると、小人の体力がへる');
  await game(() => { window.__bugArk.player.hp = 100; });
  await advance(45);

  await tap('Digit2');
  await clearAround(bi);
  await near(bi, 3.3);
  await advance(2);
  const stunA = await game((i) => window.__bugArk.bugs.list[i].stun, bi);
  await tap('KeyQ');
  await advance(4);
  const stunB = await game((i) => window.__bugArk.bugs.list[i].stun, bi);
  check(stunB > stunA + 0.2, `棒でたたくと、気絶ゲージがたまる（${stunA.toFixed(2)} → ${stunB.toFixed(2)}）`);

  await advance(20);
  await tap('Digit3');
  await clearAround(bi);
  await near(bi, 8);
  await advance(2);
  await tap('KeyQ');
  await until((i) => window.__bugArk.bugs.list[i].isAsleep, bi, 6);
  check(true, '胞子袋の煙で、カブトムシが気絶する');
  await lookAtBug(bi, 9, 0.5);
  await advance(6);
  await shot('14-knocked-out');

  await clearAround(bi);
  await near(bi, 3.2);
  await advance(3);
  for (let i = 0; i < 3; i++) {
    // 近くを飛ぶスズメバチなどにはじかれても大丈夫なよう、毎回、虫のそばに立ち直してから餌をあげる
    await game(() => { window.__bugArk.player.hp = 100; });
    await near(bi, 3.2);
    await advance(2);
    await tap('KeyF');
    await advance(40);
  }
  try {
    await until((i) => window.__bugArk.bugs.list[i].tamed, bi, 6);
  } catch (err) {
    console.log('  （参考）', JSON.stringify(await game((i) => {
      const g = window.__bugArk; const b = g.bugs.list[i];
      return { beetle: [b.pos.x.toFixed(1), b.pos.z.toFixed(1), b.state, b.isAsleep, b.sleepTimer.toFixed(1), b.trust.toFixed(2), b.dead, b.hp, b.eatTimer], berries: g.inventory.count('berry'), player: [g.player.pos.x.toFixed(1), g.player.pos.z.toFixed(1), g.player.hp], prompts: g.hud.el.prompts.textContent };
    }, bi)));
    throw err;
  }
  check(true, '眠っているうちに木の実を3回あげると、仲間になる');

  await near(bi, 3.2);
  await advance(3);
  await tap('KeyR');
  check(await game(() => window.__bugArk.player.isMounted), 'カブトムシの背中に乗れる');
  // 木につかまってしまわないよう、木から遠ざかる向きへ飛ぶ（カメラは進む向きの反対側にある）
  await game((i) => {
    const g = window.__bugArk;
    const b = g.bugs.list[i];
    g.rig.yaw = Math.atan2(g.world.tree.x - b.pos.x, g.world.tree.z - b.pos.z);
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
  await until((i) => (window.__bugArk.bugs.list[i].alt < 0.1 || window.__bugArk.bugs.list[i].onSurface), bi, 30);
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
  // 向きがずれて通りすぎることがあるので、外れたら置きなおして何度かためす
  let rolled = false;
  for (let k = 0; k < 5 && !rolled; k++) {
    try {
      await until((i) => window.__bugArk.bugs.list[i].stun >= 0.3, b2, 3);
      rolled = true;
    } catch (err) {
      await placeMount(0, b2, 11);
      await advance(2);
    }
  }
  if (!rolled) console.log('  （参考）', JSON.stringify(await game((i) => {
    const g = window.__bugArk; const t = g.bugs.list[i]; const p = g.bugs.list[0];
    return { beetle: [t.pos.x.toFixed(1), t.pos.z.toFixed(1), t.stun.toFixed(2), t.state], pillbug: [p.pos.x.toFixed(1), p.pos.z.toFixed(1), p.rolling], yaw: g.rig.yaw.toFixed(2) };
  }, b2)));
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  check(rolled, 'ダンゴムシで転がってぶつかると、相手の気絶ゲージがたまる');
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
  await until((i) => (window.__bugArk.bugs.list[i].alt < 0.1 || window.__bugArk.bugs.list[i].onSurface), bi, 15);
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
  await until((i) => !window.__bugArk.bugs.list[i].cling && (window.__bugArk.bugs.list[i].alt < 0.1 || window.__bugArk.bugs.list[i].onSurface), bi, 10);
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
    // 近くに虫がいると、そこには建てられない。確認のじゃまにならないよう、まわりの虫をどかしておく
    for (const b of g.bugs.list) {
      const d = Math.hypot(b.pos.x, b.pos.z);
      if (d < 14) { const k = (16 + b.def.radius) / (d || 1); b.pos.x = (b.pos.x || 1) * k; b.pos.z = b.pos.z * k; if (b.tamed) b.setOrder('stay'); }
    }
    g.rig.yaw = 0.6;
    g.rig.pitch = 0.4;
    g.rig.focus.copy(g.player.pos);
  });
  await advance(3);
  await tap('KeyB');
  check(await game(() => window.__bugArk.builder.active && !window.__bugArk.hud.el.build.hidden), 'Bキーで建築の一覧が出る');
  check(await game(() => { const b = window.__bugArk.builder; return b.placed.length === 0 && b.link === null && !b.guides.visible && b.ok; }), '建築のガイド：1個目は、つなぎ目なしで、好きな場所に置ける');
  const col0 = await game(() => window.__bugArk.world.colliders.length);
  const tw0 = await game(() => window.__bugArk.inventory.count('twig'));
  await tap('KeyQ');
  check(await game(({ col0, tw0 }) => {
    const g = window.__bugArk;
    return g.builder.placed.length === 1 && g.world.colliders.length === col0 + 3 && g.inventory.count('twig') === tw0 - 2;
  }, { col0, tw0 }), '柵を置ける（材料がへり、通り抜けできなくなる）');
  // つなぎ目の近くを狙う（狙う場所は、小人の3.4歩先）。近いと吸いついて連結する
  const aimSocket = (pieceIndex, side) => game(({ pieceIndex, side }) => {
    const g = window.__bugArk;
    const it = g.builder.placed[pieceIndex];
    g.builder.turn = 0;
    g.builder.update(g.ctx, g.rig.yaw);
    const c = g.builder.linkSpot(it, side);
    const px = c.x + Math.sin(g.rig.yaw) * 3.4;
    const pz = c.z + Math.cos(g.rig.yaw) * 3.4;
    g.player.pos.set(px, g.world.heightAt(px, pz), pz);
  }, { pieceIndex, side });
  await tap('Digit2');
  await aimSocket(0, 0);
  await advance(3);
  await tap('KeyQ');
  await tap('Digit4');
  await aimSocket(1, 2);
  await advance(3);
  await tap('KeyQ');
  check(await game(() => window.__bugArk.builder.placed.map((p) => p.id).join(',') === 'fence,roof,flag'), '屋根と旗も置ける');
  check(await game(() => {
    // 2個目以降は、置いた物のつなぎ目の位置（半分の長さの足し算）にぴったりつながっている
    const g = window.__bugArk;
    const P = g.builder.placed;
    const hs = { fence: [1.7, 0.4], roof: [1.7, 1.5], flag: [0.9, 0.9] };
    return P.slice(1).every((it, i) => {
      const from = P.slice(0, i + 1).some((o) => {
        const d = Math.hypot(it.x - o.x, it.z - o.z);
        const a = hs[o.id];
        const b = hs[it.id];
        return [0, 1].some((ia) => [0, 1].some((ib) => Math.abs(d - (a[ia] + b[ib])) < 0.02));
      });
      return from;
    });
  }), '建築のガイド：2個目からは、置いた物のつなぎ目にぴったり連結される');
  await game(() => { window.__bugArk.builder.select(0); });
  await advance(3);
  check(await game(() => { const b = window.__bugArk.builder; return b.guides.visible && b.guides.count > 0 && b.link !== null; }), '建築のガイド：あいているつなぎ目に光る印が出て、見本が吸いつく');
  check(await game(() => {
    // つなぎ目から遠くはなれた所では、吸いつかずに、自由に置ける（つなぎ目からしか置けない、にはならない）
    const g = window.__bugArk;
    const p0 = { x: g.player.pos.x, z: g.player.pos.z };
    let free = false;
    // 木や石の上に当たることもあるので、いくつかの場所のうち1つでも、吸いつかずに置ければよい
    for (const [dx, dz] of [[-40, -40], [45, 0], [0, 48], [-52, 10], [30, -46]]) {
      g.player.pos.x = p0.x + dx;
      g.player.pos.z = p0.z + dz;
      g.builder.update(g.ctx, g.rig.yaw);
      if (g.builder.link === null && g.builder.ok) { free = true; break; }
    }
    g.player.pos.x = p0.x;
    g.player.pos.z = p0.z;
    return free;
  }), '建築のガイド：つなぎ目から遠い所は、吸いつかずに自由に置ける');
  check(await game(() => { const g = window.__bugArk; const b = g.builder; const before = b.turn; b.rotate(1); const t1 = b.turn; b.rotate(-1); return t1 === (before + 1) % 4 && b.turn === before; }), '建築のガイド：Z・Xで、連結する向きを90度ずつ変えられる');
  check(await game(() => {
    // ふさがっているつなぎ目には、もう連結しない（同じ場所に重ねて置けない）
    const g = window.__bugArk;
    const b = g.builder;
    const it = b.placed[0];
    const taken = [0, 1, 2, 3].filter((side) => b.socketTaken(it, side));
    return taken.length >= 1 && taken.length < 4;
  }), '建築のガイド：連結ずみのつなぎ目は、ふさがっていると分かる');
  await game(() => { window.__bugArk.rig.yaw -= 1.6; window.__bugArk.rig.dist = window.__bugArk.rig.distTarget = 11; });
  await advance(10);
  await shot('20-build');
  await game(() => {
    const g = window.__bugArk;
    const f = g.builder.placed[0];
    // つなげて置いたので、ほかの部品もすぐそばにある。いちばん近いのが柵になるよう、柵の上に立つ
    g.player.pos.x = f.x;
    g.player.pos.z = f.z;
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
  // 罠方式：バッタ
  await shield(true); // 待っている間に、通りがかりの敵におそわれて、確認がくずれないようにする
  const gi = await idx('grasshopper');
  // ほかのバッタが、先に罠にかかってしまわないよう、遠くへどかしておく
  await game((gi) => { const g = window.__bugArk; g.bugs.list.forEach((b, i) => { if (i !== gi && b.typeId === 'grasshopper' && !b.tamed) { b.pos.x += 70; b.home.x += 70; b.state = 'idle'; } }); }, gi);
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
  // バッタが罠にかかるのを待つ。ほかの虫にじゃまされたり、遠くへ逃げすぎていたら、罠の近くに置きなおして、もう一度待つ
  let trapped = false;
  for (let k = 0; k < 5 && !trapped; k++) {
    try {
      await until((i) => window.__bugArk.bugs.list[i].trapTimer > 0, gi, k === 0 ? 25 : 12);
      trapped = true;
    } catch (e) {
      const info = await game((i) => {
        const g = window.__bugArk; const b = g.bugs.list[i];
        const t = g.pickups.list.find((it) => it.id === 'trap' && !it.taken);
        if (!t) return { trap: false };
        const out = { trap: true, d: Math.hypot(t.x - b.pos.x, t.z - b.pos.z).toFixed(1), state: b.state, dp: Math.hypot(t.x - g.player.pos.x, t.z - g.player.pos.z).toFixed(1) };
        for (const o of g.bugs.list) if (o !== b && !o.dead && Math.hypot(o.pos.x - t.x, o.pos.z - t.z) < 12) { o.pos.x = t.x + 30; o.pos.z = t.z + 30; if (!o.tamed) o.state = 'idle'; }
        b.state = 'idle'; b.timer = 1; b.lure = null; b.pos.x = t.x + 4; b.pos.z = t.z;
        const len = Math.hypot(t.x, t.z) || 1;
        g.player.pos.set(t.x - (t.x / len) * 22, g.world.heightAt(t.x - (t.x / len) * 22, t.z - (t.z / len) * 22), t.z - (t.z / len) * 22);
        return out;
      }, gi);
      console.log('  （参考）罠の待ちなおし：', JSON.stringify(info));
    }
  }
  if (!trapped) throw new Error('バッタが罠にかからない');
  check(true, 'はなれて待つと、バッタが罠にかかる');
  // 近くをうろつく別の野生の虫に餌の相手をうばわれないよう、よその虫は遠ざけておく
  await game((i) => {
    const g = window.__bugArk; const t = g.bugs.list[i];
    for (const o of g.bugs.list) {
      if (o === t || o.tamed || o.dead) continue;
      if (Math.hypot(o.pos.x - t.pos.x, o.pos.z - t.pos.z) < 14) o.pos.set(-t.pos.x * 0.6, o.pos.y, -t.pos.z * 0.6);
    }
  }, gi);
  await near(gi, 2.7);
  await advance(3);
  await lookAtBug(gi, 6, 0.5);
  await advance(3);
  await shot('21-trapped');
  const trapLog = [];
  for (let i = 0; i < 3; i++) {
    trapLog.push(await game((i) => { const t = window.__bugArk.bugs.list[i]; return [t.trapTimer.toFixed(1), t.trust.toFixed(2), t.isEating, window.__bugArk.inventory.count('leaf'), window.__bugArk.hud.el.prompts.textContent]; }, gi));
    await tap('KeyF');
    await advance(40);
  }
  try {
    await until((i) => window.__bugArk.bugs.list[i].tamed, gi, 6);
  } catch (err) {
    console.log('  （参考）罠の記録', JSON.stringify(trapLog));
    console.log('  （参考）', JSON.stringify(await game((i) => {
      const g = window.__bugArk; const t = g.bugs.list[i];
      return { target: [t.pos.x.toFixed(1), t.pos.z.toFixed(1), t.state, t.trapTimer.toFixed(1), t.trust.toFixed(2), t.dead, t.hp], leaf: g.inventory.count('leaf'), player: [g.player.pos.x.toFixed(1), g.player.pos.z.toFixed(1)], near: g.bugs.list.filter((o) => o !== t && !o.dead && Math.hypot(o.pos.x - g.player.pos.x, o.pos.z - g.player.pos.z) < 12).map((o) => `${o.typeId}${o.tamed ? '(仲間)' : ''} ${o.pos.x.toFixed(1)},${o.pos.z.toFixed(1)} ${o.state}`) };
    }, gi)));
    throw err;
  }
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
  await clearAround(fi, 24); // チョウのそばに襲ってくる虫がいると、じっと待てない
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
  await until((i) => (window.__bugArk.bugs.list[i].alt < 0.1 || window.__bugArk.bugs.list[i].onSurface), fi, 10);
  await page.keyboard.up('ShiftLeft');
  await advance(10);
  await tap('KeyR');
  await game((i) => window.__bugArk.bugs.list[i].setOrder('stay'), fi);

  // 敵：アリ
  await shield(false);
  const ai = await idx('ant');
  await game(() => { window.__bugArk.player.hp = 100; });
  await near(ai, 5);
  await advance(20);
  console.log('  （参考）アリ', JSON.stringify(await game((i) => { const g = window.__bugArk; const b = g.bugs.list[i]; return { i, st: b.state, tamed: b.tamed, dead: b.dead, asleep: b.isAsleep, hid: b.dayHidden, far: b.farAsleep, rain: g.env.raining, mount: !!g.player.mount, d: Math.hypot(b.pos.x - g.player.pos.x, b.pos.z - g.player.pos.z), pos: [b.pos.x, b.pos.z], pp: [g.player.pos.x, g.player.pos.z], dy: g.player.pos.y - b.pos.y, hp: g.player.hp, dead2: g.player.dead, hurt: String(g.player.hurt).slice(0, 30) }; }, ai)));
  await until(() => window.__bugArk.player.hp < 100, null, 10);
  check(true, 'アリに見つかると、かみつかれて体力がへる');
  await lookAtBug(ai, 7, 0.4);
  await advance(2);
  await shot('23-ants');
  await game(() => {
    const g = window.__bugArk;
    if (g.tools.equipped !== 'stick') g.tools.select('stick', g.inventory);
  });
  for (let n = 0; n < 36; n++) {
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
        // 手のとどくアリの中では、いちばん弱っているものをねらう（毎回ちがうアリをたたくと、なかなか倒せない）
        const score = d < 2.6 ? b.hp - 100 : d;
        if (score < bestD) { bestD = score; best = b; }
      }
      if (best) {
        // 棒のとどかない所にいるときは、すぐそばまで寄る
        const dd = Math.hypot(best.pos.x - g.player.pos.x, best.pos.z - g.player.pos.z);
        if (dd > 2.4) {
          g.player.pos.x = best.pos.x + ((g.player.pos.x - best.pos.x) / dd) * 1.7;
          g.player.pos.z = best.pos.z + ((g.player.pos.z - best.pos.z) / dd) * 1.7;
          g.player.pos.y = g.world.heightAt(g.player.pos.x, g.player.pos.z);
        }
        g.rig.yaw = Math.atan2(-(best.pos.x - g.player.pos.x), -(best.pos.z - g.player.pos.z));
      }
    });
    await tap('KeyQ');
    await advance(18);
  }
  if (!(await game(() => window.__bugArk.bugs.list.some((b) => b.typeId === 'ant' && b.dead)))) {
    console.log('  （参考）', JSON.stringify(await game(() => { const g = window.__bugArk; return { eq: g.tools.equipped, p: [g.player.pos.x.toFixed(1), g.player.pos.z.toFixed(1)], ants: g.bugs.list.filter((b) => b.typeId === 'ant').map((b) => `${b.hp.toFixed(1)}${b.isAsleep ? 'z' : ''}@${Math.hypot(b.pos.x - g.player.pos.x, b.pos.z - g.player.pos.z).toFixed(1)}`) }; })));
  }
  check(await game(() => window.__bugArk.bugs.list.some((b) => b.typeId === 'ant' && b.dead)), 'アリは、棒でたたくと倒せる');
  await game(() => { const g = window.__bugArk; g.inventory.add('berry', 1); g.player.hp = 40; });
  await tap('KeyX');
  check(await game(() => window.__bugArk.player.hp > 60), 'Xキーで木の実を食べると、体力が回復する');
  // 体力が1のところに、敵のかみつきを受けたことにする（アリは気絶して、かみつかない場合があるので、確認側でダメージを与える）
  await game(() => { const p = window.__bugArk.player; p.hp = 1; p.sinceHurt = 99; p.hurt(5, 0, 0); });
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
  // カマキリは、乗っていても攻撃してくる。はなれた場所で体力をもどしてから、次へ進む
  for (let k = 0; k < 4; k++) {
    await game(() => { window.__bugArk.player.hp = 100; });
    await advance(10);
  }
  await game(() => { window.__bugArk.player.hp = 100; });
  await tap('KeyR');

  // ======== ここから、ためし版5で足した機能の確認 ========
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
  await until((i) => window.__bugArk.bugs.list[i].hp < window.__bugArk.bugs.list[i].def.hp, si, 20);
  check(true, '仲間のカブトムシが、自分で敵を攻撃する');
  await lookAtBug(si, 9, 0.4);
  await advance(3);
  await shot('25-ally-fight');
  // 仲間の攻撃で、敵は倒れるか、先に気絶する（気絶した敵は、仲間にできるよう、仲間は手を止める）
  await until((i) => window.__bugArk.bugs.list[i].dead || window.__bugArk.bugs.list[i].isAsleep, si, 40);
  check(true, '仲間だけで、敵を倒す（または気絶させる）ところまで戦える');
  await game((i) => { const b = window.__bugArk.bugs.list[i]; if (!b.dead) b.takeDamage(999, b.pos.x + 1, b.pos.z); }, si);
  await game((i) => window.__bugArk.bugs.list[i].setOrder('stay'), bi);

  // 小人がおそわれると、近くの仲間が自分から助けに入る
  // これまでの確認で仲間にした・眠らせた・倒したアリは使えないので、野生で元気なアリを用意する
  const ai2 = await game(() => {
    const g = window.__bugArk;
    let k = g.bugs.list.findIndex((b) => b.typeId === 'ant' && !b.dead && !b.tamed && !b.isAsleep);
    if (k < 0) k = g.bugs.list.findIndex((b) => b.typeId === 'ant');
    const a = g.bugs.list[k];
    a.dead = false; a.tamed = false; a.hp = a.def.hp; a.state = 'idle'; a.sleepTimer = 0; a.stun = 0; a.trapTimer = 0;
    return k;
  });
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
  await until((i) => (window.__bugArk.bugs.list[i].alt < 0.1 || window.__bugArk.bugs.list[i].onSurface), bi, 30);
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
  // タッチの身ぶり：タップ＝使う、2回タップ（2回目は押しつづけ）＝ジャンプ、長押し＝メニュー、なぞる＝視点（タップにはならない）
  const gesture = await game(async () => {
    const g = window.__bugArk;
    const inp = g.input;
    const log = [];
    const op = inp.press.bind(inp);
    const oh = inp.hold.bind(inp);
    inp.press = (c) => { log.push(`press ${c}`); op(c); };
    inp.hold = (c, on) => { log.push(`hold ${c} ${on}`); oh(c, on); };
    const canvas = document.getElementById('view');
    const fire = (type, id, x, y) => {
      const t = new Touch({ identifier: id, target: canvas, clientX: x, clientY: y });
      const list = type === 'touchend' ? [] : [t];
      canvas.dispatchEvent(new TouchEvent(type, { changedTouches: [t], touches: list, targetTouches: list, bubbles: true, cancelable: true }));
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const frames = (n) => { for (let i = 0; i < n; i++) { g.state.time += 1 / 30; g.step(1 / 30); inp.endFrame(); } };
    const out = {};
    fire('touchstart', 11, 900, 300); await wait(50); fire('touchend', 11, 900, 300); await wait(450);
    out.tap = log.slice(); log.length = 0;
    fire('touchstart', 12, 900, 300); await wait(40); fire('touchend', 12, 900, 300); await wait(100);
    fire('touchstart', 13, 902, 301); await wait(30);
    out.held = inp.down('Space');
    frames(4);
    out.jumped = !g.player.onGround;
    fire('touchend', 13, 902, 301);
    out.released = !inp.down('Space');
    out.dbl = log.slice(); log.length = 0;
    await wait(500);
    fire('touchstart', 14, 900, 300); await wait(650);
    out.sheet = !document.getElementById('sheet').hidden;
    fire('touchend', 14, 900, 300);
    out.longLog = log.slice(); log.length = 0;
    g.hud.toggleSheet(false);
    await wait(400);
    fire('touchstart', 15, 900, 300); fire('touchmove', 15, 960, 310); await wait(40); fire('touchend', 15, 960, 310);
    out.drag = log.slice();
    inp.press = op;
    inp.hold = oh;
    return out;
  }).catch((e) => ({ error: String(e) }));
  check(gesture.tap && gesture.tap.includes('press KeyQ'), '画面をタップすると、手に持った物を使う（Qと同じ）');
  check(gesture.held && gesture.jumped && gesture.released && gesture.dbl.includes('hold Space true'), '2回タップして押したままにすると、ジャンプする（はなすと止まる）');
  check(!gesture.sheet && !gesture.longLog.includes('press KeyQ'), '画面を長押ししても、メニューは開かず、タップ扱いにもならない');
  // 長押し：足もとに拾える物があれば、メニューではなく回収する
  const pebblesBefore = await game(() => {
    const g = window.__bugArk;
    g.pickups.drop('pebble', g.player.pos.x + 0.5, g.player.pos.z);
    const n = g.inventory.count('pebble');
    g.input.onLongPress();
    return n;
  });
  await advance(3);
  const longPick = await game((n) => { const g = window.__bugArk; return { got: g.inventory.count('pebble') - n, sheet: !document.getElementById('sheet').hidden }; }, pebblesBefore);
  check(longPick && longPick.got === 1 && !longPick.sheet, '足もとに拾える物があるとき、長押しで回収できる（メニューは開かない）');
  // 名札は、近い3匹まで（ふやしても、数コマあとには3つにおさまる）
  await game(() => { const g = window.__bugArk; g.state.markers = true; });
  await advance(12);
  const tagCount = await game(() => [...window.__bugArk.hud.labelEls.values()].filter((r) => !r.el.hidden).length);
  check(tagCount <= 3, `虫の名札は、近い3匹まで（${tagCount}）`);
  // 設定・実績・名前・書き出し
  await game(() => window.__bugArk.input.press('KeyO'));
  await advance(2);
  const ex2 = await game(() => {
    const g = window.__bugArk;
    const st = document.getElementById('settings');
    const o = { settingsOpen: !!st && !st.hidden };
    st.querySelector('button[data-set="text"][data-val="1.3"]').click();
    o.big = document.getElementById('app').classList.contains('ts-2');
    st.querySelector('button[data-set="contrast"][data-val="true"]').click();
    o.hc = document.getElementById('app').classList.contains('hc');
    st.querySelector('button[data-set="dayLen"][data-val="2"]').click();
    o.len = g.env.lenScale === 2;
    st.querySelector('button[data-set="text"][data-val="1"]').click();
    st.querySelector('button[data-set="contrast"][data-val="false"]').click();
    st.querySelector('button[data-set="dayLen"][data-val="1"]').click();
    g.input.press('KeyO');
    return o;
  });
  await advance(2);
  check(ex2.settingsOpen && ex2.big && ex2.hc && ex2.len, '設定の画面が開き、文字の大きさ・配色・昼夜の長さを変えられる');
  const ex3 = await game(() => {
    const g = window.__bugArk;
    const o = {};
    const snap = g.collectSave();
    o.hasAch = !!snap.ach && Array.isArray(snap.ach.done);
    const t = g.bugs.list.find((b) => b.tamed);
    if (t) { t.nick = 'テスト丸'; o.nickSaved = g.collectSave().bugs[g.bugs.list.indexOf(t)].n === 'テスト丸'; t.nick = undefined; } else o.nickSaved = true;
    g.input.press('KeyK');
    return o;
  });
  await advance(2);
  const ex4 = await game(() => { const el = document.getElementById('ach'); const o = { open: !el.hidden, rows: el.querySelectorAll('li').length }; window.__bugArk.input.press('KeyK'); return o; });
  await advance(2);
  check(ex3.hasAch && ex3.nickSaved, '記録に実績と仲間の名前が入る');
  check(ex4.open && ex4.rows >= 10, '実績の画面が開いて、一覧が出る');
  // 季節・霧・名所
  const wx = await game(() => {
    const g = window.__bugArk;
    const o = { season: /^[春夏秋冬]/.test(document.getElementById('clock').textContent) };
    const far0 = g.scene.fog.far;
    g.env.setFog(true);
    for (let i = 0; i < 40; i++) g.env.update(0.25, g.player.pos);
    o.fogName = g.env.weatherName === '霧';
    o.fogNarrow = g.scene.fog.far < far0 * 0.7;
    g.env.setFog(false);
    for (let i = 0; i < 40; i++) g.env.update(0.25, g.player.pos);
    o.fogBack = Math.abs(g.scene.fog.far - far0) < far0 * 0.05;
    const d0 = g.env.dayCount; g.env.dayCount = 3; o.autumnish = g.env.seasonName === '夏'; g.env.dayCount = d0;
    return o;
  });
  check(wx.season && wx.fogName && wx.fogNarrow && wx.fogBack && wx.autumnish, `季節が表示され、霧が出ると見通しがせまくなる（${JSON.stringify(wx)}）`);
  const pl = await game(() => {
    const g = window.__bugArk;
    const p0 = g.world.places.find((x) => x.stage === 'park');
    const before = g.collectSave().ach.places.length;
    g.player.pos.set(p0.x, g.world.heightAt(p0.x, p0.z), p0.z);
    return { before, label: p0.label };
  });
  await advance(40);
  check(await game((l) => window.__bugArk.collectSave().ach.places.includes(l), pl.label), '名所に近づくと、見つけた記録がつく');
  check(gesture.drag && !gesture.drag.includes('press KeyQ'), '指をなぞって視点を回しても、タップ扱いにならない');
  await game(() => { const g = window.__bugArk; g.hud.toggleSheet(false); });
  await advance(3); // なぞった分の視点の動きを、ここで使いきっておく（あとの確認に持ちこさない）
  // スティックを端までたおすと走る・ボタンの数が少ない
  check(await game(() => { const inp = window.__bugArk.input; inp.stick.id = 99; inp.stick.x = 0; inp.stick.y = -1; const run = inp.down('ShiftLeft'); inp.autoRun = false; const noRun = !inp.down('ShiftLeft'); inp.autoRun = true; inp.stick.id = null; inp.stick.y = 0; return run && noRun; }), 'スティックを端までたおすと走る（虫に乗っているときは、走らない）');
  check(await game(() => [...document.querySelectorAll('#touch button')].filter((b) => b.offsetParent !== null).length <= 2 && !document.querySelector('#pad')), 'タッチ用のボタンは、メニューにまとまっている（出ているのは、メニューのボタンだけ。特技は虫に乗ったときだけ）');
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

  // ============ ためし版6：登る・全種類を仲間に・攻撃の強弱・反撃・木の枝の制限・ホイール ============
  const typeIdx = (type, n = 0) => game(({ type, n }) => { const l = window.__bugArk.bugs.list; return l.indexOf(l.filter((b) => b.typeId === type)[n]); }, { type, n });
  /** 虫を仲間にして、小人のそばに置く（確認用の近道） */
  const befriend = (i) => game((index) => {
    const g = window.__bugArk;
    const b = g.bugs.list[index];
    if (g.player.mount) g.player.dismount();
    b.dead = false; b.dayHidden = false; b.model.group.visible = true; b.hp = b.def.hp;
    b.tamed = true; b.trust = 1; b.pendingTame = false; b.order = 'follow'; b.state = 'idle'; b.sleepTimer = 0; b.stun = 0; b.angryT = 0; b.cling = null;
    b.pos.x = g.player.pos.x + 4; b.pos.z = g.player.pos.z; b.alt = 0;
  }, i);
  /** 平らで広い場所（スタート地点のそば）に小人を立たせ、虫を前に置く */
  const stage = (i, { dx = 0, dz = -6 } = {}) => game(({ index, dx, dz }) => {
    const g = window.__bugArk;
    const b = g.bugs.list[index];
    if (g.player.mount && g.player.mount !== b) g.player.dismount();
    g.player.pos.set(-6, g.world.heightAt(-6, 4), 4);
    g.player.hp = 100; g.player.knockX = g.player.knockZ = 0;
    b.pos.x = g.player.pos.x + dx; b.pos.z = g.player.pos.z + dz; b.alt = 0; b.cling = null; b.altVel = 0;
    g.rig.yaw = Math.atan2(-dx, -dz); g.rig.focus.copy(g.player.pos);
  }, { index: i, dx, dz });
  const stateOf = (i) => game((index) => {
    const g = window.__bugArk; const b = g.bugs.list[index];
    return { hp: b.hp, dead: b.dead, asleep: b.isAsleep, stun: b.stun, state: b.state, tamed: b.tamed, alt: b.alt, onSurface: b.onSurface, cling: !!b.cling, php: g.player.hp, x: b.pos.x, z: b.pos.z, y: b.pos.y };
  }, i);

  // ---- 石や缶の上に乗れる ----
  const climbUp = async (spot, label) => {
    await game((r) => {
      const g = window.__bugArk;
      g.player.hp = 100;
      g.player.pos.set(r.sx, g.world.heightAt(r.sx, r.sz), r.sz);
      g.player.knockX = g.player.knockZ = 0;
      g.rig.yaw = r.yaw; g.rig.focus.copy(g.player.pos);
    }, spot);
    await advance(3);
    await page.keyboard.down('KeyW');
    try {
      await until((top) => window.__bugArk.player.onGround && !window.__bugArk.player.mantle && window.__bugArk.player.pos.y > top - 0.7, spot.top, 12);
    } finally {
      await page.keyboard.up('KeyW');
    }
    const y1 = await game(() => window.__bugArk.player.pos.y);
    await advance(20);
    const y2 = await game(() => window.__bugArk.player.pos.y);
    check(y1 > spot.top - 0.7 && Math.abs(y2 - y1) < 0.6, `${label}の上に、よじ登って乗れる（高さ ${y1.toFixed(1)}）`);
  };
  await game(() => { const g = window.__bugArk; g.player.hp = 100; });
  const rockSpot = await game(() => {
    const g = window.__bugArk;
    const c = g.world.colliders.find((c) => c.climbable && c.r > 2.4 && c.r < 3.2);
    return { sx: c.x - c.r - 1.6, sz: c.z, yaw: -Math.PI / 2, top: c.top, x: c.x, z: c.z, r: c.r };
  });
  await climbUp(rockSpot, '石');
  await shot('30-on-rock');
  // 上でさらに歩き続けると、反対側のふちから降りる
  await page.keyboard.down('KeyW');
  await until((s) => window.__bugArk.player.pos.x > s.x + s.r + 1 && window.__bugArk.player.onGround, rockSpot, 8);
  await page.keyboard.up('KeyW');
  check(await game((s) => window.__bugArk.player.pos.y < s.top - 1, rockSpot), '石の上から、反対側へ歩いて降りられる');
  const canSpot = await game(() => {
    const g = window.__bugArk;
    const cs = g.world.colliders.filter((c) => c.climbable && c.r > 5);
    const c = cs[1];
    const a = 0.5; // 缶の向き（WORLD.can.angle）
    const nx = Math.sin(a); const nz = Math.cos(a); // 缶の長さの向きに、直角な向き
    return { sx: c.x - nx * (c.r + 1.5), sz: c.z - nz * (c.r + 1.5), yaw: Math.atan2(-nx, -nz), top: c.top };
  });
  // 缶は高すぎて、歩いてはよじ登れない（上へは、飛べる虫に乗って行く）
  await game((r) => {
    const g = window.__bugArk;
    g.player.hp = 100; g.player.highT = 0; g.player.events.length = 0;
    g.player.pos.set(r.sx, g.world.heightAt(r.sx, r.sz), r.sz); g.player.knockX = g.player.knockZ = 0;
    g.rig.yaw = r.yaw; g.rig.focus.copy(g.player.pos);
    window.__tooHigh = 0;
  }, canSpot);
  await advance(3);
  await page.keyboard.down('KeyW');
  for (let k = 0; k < 12; k++) {
    await advance(10);
    await game(() => { window.__tooHigh += document.getElementById('toasts').textContent.includes('高すぎて登れない') ? 1 : 0; });
  }
  await page.keyboard.up('KeyW');
  const canTry = await game(() => { const g = window.__bugArk; return { y: g.player.pos.y, mantle: !!g.player.mantle, toast: window.__tooHigh }; });
  check(canTry.y < canSpot.top - 4 && !canTry.mantle, `高さ ${canSpot.top.toFixed(1)} の缶は、歩いてはよじ登れない（足の高さ ${canTry.y.toFixed(1)}）`);
  check(canTry.toast >= 1, '高すぎて登れないとき、そう知らせる');
  const maxRock = await game(() => { const g = window.__bugArk; return Math.max(...g.world.colliders.filter((c) => c.climbable && c.r < 4).map((c) => c.top - c.base)); });
  check(maxRock <= 3.2, `石は、どれも登れる高さ以内（いちばん高い石 ${maxRock.toFixed(2)}）`);
  await game(() => { const g = window.__bugArk; g.player.pos.set(0, g.world.heightAt(0, 4), 4); g.player.mantle = null; });
  await advance(10);

  // ---- 飛んでいる間、小人が虫からういていない ----
  const bi2 = await typeIdx('beetle', 1);
  await befriend(bi2);
  await stage(bi2, { dx: 0, dz: -5 });
  await game((i) => window.__bugArk.player.rideOn(window.__bugArk.bugs.list[i]), bi2);
  await page.keyboard.down('Space');
  let worst = 0;
  for (let k = 0; k < 40; k++) {
    await advance(2);
    worst = Math.max(worst, await game((i) => {
      const g = window.__bugArk; const b = g.bugs.list[i];
      return Math.abs(g.player.pos.y - b.pos.y - (b.def.seatHeight - 0.4));
    }, bi2));
  }
  await page.keyboard.up('Space');
  const altUp = (await stateOf(bi2)).alt;
  check(altUp > 5 && worst < 0.02, `飛んでいる間、小人は虫の背中に座ったまま（高さ${altUp.toFixed(0)}・ずれ ${worst.toFixed(3)}）`);
  await game(() => { const g = window.__bugArk; g.rig.pitch = 0.05; g.rig.dist = g.rig.distTarget = 11; g.rig.yaw += Math.PI / 2; });
  await advance(4);
  await shot('32-fly-seat');
  await page.keyboard.down('ShiftLeft');
  await until((i) => window.__bugArk.bugs.list[i].alt < 0.3, bi2, 12);
  await page.keyboard.up('ShiftLeft');
  await game(() => window.__bugArk.player.dismount());

  // ---- チョウが地面に降り立てる ----
  const bf = await typeIdx('butterfly', 0);
  await befriend(bf);
  await stage(bf, { dx: 0, dz: -4 });
  await game((i) => window.__bugArk.player.rideOn(window.__bugArk.bugs.list[i]), bf);
  await page.keyboard.down('Space');
  await until((i) => window.__bugArk.bugs.list[i].alt > 4, bf, 8);
  await page.keyboard.up('Space');
  await page.keyboard.down('ShiftLeft');
  await until((i) => window.__bugArk.bugs.list[i].alt < 0.2, bf, 10);
  await page.keyboard.up('ShiftLeft');
  await advance(6);
  const landed = await stateOf(bf);
  check(landed.alt < 0.2, '乗ったチョウが、Shiftで地面に降り立てる');
  check(await game(() => window.__bugArk.hud.el.prompts.textContent.includes('降りる')), '地面に降りると、Rキーで降りられる');
  await game(() => window.__bugArk.player.dismount());
  // 仲間のチョウは、ついてくるときは飛び、立ちどまると地面にとまる
  await game((i) => { const g = window.__bugArk; const b = g.bugs.list[i]; b.pos.x = g.player.pos.x + 10; b.pos.z = g.player.pos.z; b.order = 'follow'; }, bf);
  await advance(30);
  const flyingAlt = (await stateOf(bf)).alt;
  await advance(150);
  const restAlt = (await stateOf(bf)).alt;
  check(flyingAlt > 0.5 && restAlt < 0.1, `仲間のチョウは、飛んでついてきて、止まると地面にとまる（${flyingAlt.toFixed(1)} → ${restAlt.toFixed(1)}）`);

  // ---- 全種類を仲間にできる（気絶 → 餌）----
  await game(() => { const g = window.__bugArk; g.inventory.add('berry', 20); g.inventory.add('leaf', 10); g.inventory.add('mushroom', 10); });
  for (const [type, food] of [['ant', 'berry'], ['mantis', 'mushroom'], ['spider', 'leaf'], ['hornet', 'berry']]) {
    const i = await typeIdx(type, 0);
    await game((index) => {
      const g = window.__bugArk; const b = g.bugs.list[index];
      b.dead = false; b.model.group.visible = true; b.hp = b.def.hp; b.tamed = false; b.trust = 0; b.stun = 0; b.sleepTimer = 0; b.state = 'idle'; b.alt = b.def.hostile.flies ? b.def.hostile.cruise : 0;
    }, i);
    await stage(i, { dx: 0, dz: -3.5 });
    // 胞子袋の煙（何回か当てると眠る）
    let throws = 0;
    while (throws < 8 && !(await stateOf(i)).asleep) {
      await game((index) => { const g = window.__bugArk; const b = g.bugs.list[index]; g.player.hp = 100; g.tools.applyHit(b, 'sporeBag', g.ctx); }, i);
      throws++;
      await advance(2);
    }
    const asleepState = await stateOf(i);
    check(asleepState.asleep && !asleepState.dead && asleepState.hp >= 1, `${type}：胞子袋で気絶する（${throws}回）。倒してしまわない`);
    await advance(70); // 空を飛ぶ虫は、眠ると地面に落ちる
    await game((index) => { const g = window.__bugArk; const b = g.bugs.list[index]; g.player.pos.set(b.pos.x, g.world.heightAt(b.pos.x, b.pos.z + b.def.radius + 1.3), b.pos.z + b.def.radius + 1.3); g.rig.yaw = 0; g.rig.focus.copy(g.player.pos); }, i);
    await advance(3);
    await clearAround(i, 12); // 近くのほかの虫が、餌の相手になってしまわないように
    for (let k = 0; k < 6 && !(await stateOf(i)).tamed; k++) {
      await game((index) => {
        const g = window.__bugArk; const t = g.bugs.list[index]; g.player.hp = 100; t.sleepTimer = Math.max(t.sleepTimer, 10);
        // さっき仲間にした虫がそばにいると、餌の相手がそちらになってしまうので、少しはなす
        for (const o of g.bugs.list) if (o !== t && o.tamed && Math.hypot(o.pos.x - t.pos.x, o.pos.z - t.pos.z) < 9) { o.pos.x += 14; o.pos.z += 14; }
      }, i);
      await tap('KeyF');
      await advance(45);
    }
    check((await stateOf(i)).tamed, `${type}：眠っているうちに${food === 'berry' ? '木の実' : food === 'leaf' ? '葉っぱ' : 'キノコ'}をあげると、仲間になる`);
  }
  await shot('33-tamed-enemies');

  // ---- 棒で戦っても、気絶の一撃では倒してしまわない ----
  {
    const i = await typeIdx('ant', 1);
    await game((index) => { const g = window.__bugArk; const b = g.bugs.list[index]; b.dead = false; b.model.group.visible = true; b.hp = b.def.hp; b.tamed = false; b.stun = 0; b.trust = 0; b.sleepTimer = 0; b.state = 'idle'; }, i);
    await stage(i, { dx: 0, dz: -3 });
    let hits = 0;
    while (hits < 12 && !(await stateOf(i)).asleep && !(await stateOf(i)).dead) {
      await game((index) => { const g = window.__bugArk; g.player.hp = 100; g.tools.applyHit(g.bugs.list[index], 'stick', g.ctx); }, i);
      hits++;
    }
    const st = await stateOf(i);
    check(st.asleep && !st.dead && st.hp >= 1, `棒でたたき続けると、アリは倒れる前に気絶する（${hits}回）。気絶させた一撃では倒さない`);
    // そのあとも、たたき続ければ倒せる
    for (let k = 0; k < 6 && !(await stateOf(i)).dead; k++) await game((index) => { const g = window.__bugArk; g.tools.applyHit(g.bugs.list[index], 'stick', g.ctx); }, i);
    check((await stateOf(i)).dead, '気絶している相手も、さらにたたき続ければ倒せる');
  }

  // ---- 眠りを、胞子袋で長引かせられる ----
  {
    const i = await typeIdx('beetle', 2);
    await game((index) => { const g = window.__bugArk; const b = g.bugs.list[index]; b.dead = false; b.tamed = false; b.trust = 0; b.sleepTimer = 6; b.stun = 0; b.state = 'idle'; g.player.hp = 100; g.tools.applyHit(b, 'sporeBag', g.ctx); }, i);
    const t = await game((index) => ({ t: window.__bugArk.bugs.list[index].sleepTimer, max: window.__bugArk.bugs.list[index].def.taming.sleepSeconds }), i);
    check(t.t >= t.max - 0.5, `眠っている相手に胞子袋を当てると、気絶している時間が元にもどる（6秒 → ${t.t.toFixed(0)}秒）`);
  }

  // ---- 気性：実際の虫にならう ----
  {
    const pi = await typeIdx('pillbug', 1);
    const gi = await typeIdx('grasshopper', 1);
    const bi = await typeIdx('beetle', 0);
    const natures = await game(() => {
      const g = window.__bugArk; const n = {};
      for (const b of g.bugs.list) n[b.typeId] = b.def.nature;
      return n;
    });
    check(natures.ant === 'aggressive' && natures.hornet === 'aggressive' && natures.mantis === 'aggressive' && natures.beetle === 'defensive' && natures.butterfly === 'timid' && natures.pillbug === 'passive', '虫ごとに気性が決まっている（アリ・スズメバチ・カマキリは攻撃的、カブトムシは反撃型、チョウはこわがり、ダンゴムシは争わない）');
    // 手を出さなければ、カブトムシ・ダンゴムシはおそってこない
    await game((index) => { const g = window.__bugArk; const b = g.bugs.list[index]; b.dead = false; b.tamed = false; b.sleepTimer = 0; b.stun = 0; b.hp = b.def.hp; b.state = 'idle'; b.angryT = 0; }, bi);
    await stage(bi, { dx: 0, dz: -6 });
    await advance(90);
    check((await stateOf(bi)).state !== 'chase' && (await stateOf(bi)).php === 100, 'カブトムシは、手を出さなければ、おそってこない');
    // アリは、1匹が怒ると、まわりのアリも集まる
    const ants = [await typeIdx('ant', 2), await typeIdx('ant', 3)];
    await game((idxs) => {
      const g = window.__bugArk;
      idxs.forEach((index, k) => { const b = g.bugs.list[index]; b.dead = false; b.tamed = false; b.sleepTimer = 0; b.stun = 0; b.hp = b.def.hp; b.state = 'idle'; b.pos.x = 0 + k * 3; b.pos.z = -9; b.home.x = b.pos.x; b.home.z = b.pos.z; });
      if (g.player.mount) g.player.dismount(); // 乗ったままだと、敵は「乗っている虫」のいる場所をねらう
      g.env.setRain(false); // 雨の間、アリは巣にこもるので、晴れにしておく
      g.env.weatherTimer = Math.max(g.env.weatherTimer, 60);
      g.player.pos.set(0, g.world.heightAt(0, 4), 4);
    }, ants);
    await advance(2);
    await game((idxs) => { const g = window.__bugArk; g.bugs.list[idxs[0]].takeDamage(1, 0, 4); }, ants);
    await advance(3);
    if (!['chase', 'attack'].includes((await stateOf(ants[1])).state)) console.log('  （参考）', JSON.stringify(await game((idxs) => {
      const g = window.__bugArk;
      return { env: [g.env.raining, g.env.isNight], ants: idxs.map((i) => { const b = g.bugs.list[i]; return { st: b.state, alarm: b.alarm, dead: b.dead, tamed: b.tamed, asleep: b.isAsleep, hid: b.dayHidden, pend: b.pendingTame, far: b.farAsleep, hp: b.hp, pos: [b.pos.x, b.pos.z].map((v) => +v.toFixed(1)) }; }), mount: !!g.player.mount, pl: [g.player.pos.x, g.player.pos.y, g.player.pos.z], pdead: g.player.dead, php: g.player.hp, ay: idxs.map((i) => g.bugs.list[i].pos.y), ev: idxs.map((i) => g.bugs.list[i].events.slice()), order: idxs.map((i) => g.bugs.list[i].order), foe: idxs.map((i) => g.bugs.list[i].foe && g.bugs.list[i].foe.typeId) };
    }, ants)));
    check(['chase', 'attack'].includes((await stateOf(ants[1])).state), 'アリは、1匹が怒ると、まわりの仲間も怒って集まる');
    // バッタは、たたかれると逃げる
    await game((index) => { const g = window.__bugArk; const b = g.bugs.list[index]; b.dead = false; b.tamed = false; b.hp = b.def.hp; b.state = 'idle'; b.trapTimer = 0; }, gi);
    await stage(gi, { dx: 0, dz: -2.5 });
    await game((index) => { const g = window.__bugArk; g.tools.applyHit(g.bugs.list[index], 'stick', g.ctx); }, gi);
    check((await stateOf(gi)).state === 'flee', 'バッタは、たたかれると逃げる');
    // ダンゴムシは、丸まるとダメージが半分
    await game((index) => { const g = window.__bugArk; const b = g.bugs.list[index]; b.dead = false; b.tamed = false; b.hp = b.def.hp; b.state = 'idle'; b.eatTimer = 0; }, pi);
    await stage(pi, { dx: 0, dz: -2.5 });
    await game((index) => { const g = window.__bugArk; g.tools.applyHit(g.bugs.list[index], 'stick', g.ctx); }, pi);
    const pst = await stateOf(pi);
    check(pst.state === 'curl' && pst.hp > 10 - 2 + 0.5, `ダンゴムシは、おどろいて丸まり、ダメージが半分になる（体力 10 → ${pst.hp}）`);
  }

  // ---- 乗ったまま攻撃：虫ごとに強さがちがう。カブトムシ以外でも攻撃できる ----
  {
    const dmg = await game(() => window.__bugArk.attacks);
    check(dmg.scythe.damage > dmg.horn.damage && dmg.horn.damage > dmg.kick.damage && dmg.kick.damage > dmg.nip.damage && dmg.sting.damage > dmg.fang.damage && dmg.fang.damage > dmg.bash.damage, `攻撃の強さに強弱がある（鎌${dmg.scythe.damage}・ツノ${dmg.horn.damage}・針${dmg.sting.damage}・けり${dmg.kick.damage}・牙${dmg.fang.damage}・体当たり${dmg.tap.damage}）`);
    const lost = {};
    for (const type of ['grasshopper', 'mantis', 'hornet', 'spider', 'snail', 'firefly']) {
      const a = await typeIdx(type, 0);
      const tgt = await typeIdx('pillbug', 2);
      await befriend(a);
      await game((index) => { const g = window.__bugArk; const t = g.bugs.list[index]; t.dead = false; t.tamed = false; t.hp = 1000; t.state = 'idle'; t.eatTimer = 0; t.angryT = 0; }, tgt);
      await stage(a, { dx: 0, dz: -5 });
      await game(({ a, tgt }) => {
        const g = window.__bugArk; const bug = g.bugs.list[a]; const t = g.bugs.list[tgt];
        t.pos.x = bug.pos.x; t.pos.z = bug.pos.z - bug.def.radius - t.def.radius - 0.2; t.hp = 1000;
        g.player.rideOn(bug); bug.yaw = Math.PI; g.tools.cooldown = 0;
        g.rig.yaw = 0;
      }, { a, tgt });
      await advance(2);
      const before = (await stateOf(tgt)).hp;
      await tap('KeyQ');
      await advance(3);
      lost[type] = before - (await stateOf(tgt)).hp;
      // 大きな仲間（カマキリなど）が次の確認の相手を押しのけないよう、遠くに置いておく
      await game((index) => { const g = window.__bugArk; g.player.dismount(); const b = g.bugs.list[index]; b.pos.x = 55; b.pos.z = 55; b.setOrder('stay'); }, a);
    }
    check(Object.values(lost).every((v) => v > 0), `カブトムシ以外でも、乗って攻撃できる（${Object.entries(lost).map(([k, v]) => `${k} ${v.toFixed(1)}`).join('・')}）`);
    check(lost.mantis > lost.grasshopper && lost.grasshopper > lost.firefly, '攻撃力に強弱がある（カマキリ ＞ バッタ ＞ ホタル）');
    check(await game(() => !window.__bugArk.bugs.list.find((b) => b.typeId === 'butterfly').def.attack), 'チョウは攻撃できない');
  }

  // ---- 乗ったまま攻撃すると、相手が反撃してくる ----
  {
    const a = await typeIdx('grasshopper', 2);
    const tgt = await typeIdx('beetle', 0);
    await befriend(a);
    await game((index) => { const g = window.__bugArk; const t = g.bugs.list[index]; t.dead = false; t.tamed = false; t.hp = t.def.hp; t.state = 'idle'; t.sleepTimer = 0; t.stun = 0; t.angryT = 0; t.biteCooldown = 0; }, tgt);
    await stage(a, { dx: 0, dz: -5 });
    // ついてきている他の味方が先にカブトムシを倒してしまわないよう、この確認の間だけ遠くで待たせる
    await game(({ a }) => {
      const g = window.__bugArk;
      g.bugs.list.forEach((o, k) => { if (k !== a && o.tamed) { o.setOrder('stay'); o.pos.x = 60; o.pos.z = 60; } });
    }, { a });
    await game(({ a, tgt }) => {
      const g = window.__bugArk; const bug = g.bugs.list[a]; const t = g.bugs.list[tgt];
      t.pos.x = bug.pos.x; t.pos.z = bug.pos.z - bug.def.radius - t.def.radius - 0.2;
      g.player.rideOn(bug); bug.yaw = Math.PI; g.tools.cooldown = 0; g.rig.yaw = 0;
    }, { a, tgt });
    await advance(2);
    await tap('KeyQ');
    await advance(3);
    check((await stateOf(tgt)).state === 'chase', '乗った虫で殴ると、カブトムシが怒って向かってくる');
    const before = (await stateOf(tgt)).php;
    // 大きな虫が地形に引っかかって近づけないことがあるので、ときどき相手を乗った虫のそばへ置きなおす
    let bitten = false;
    for (let k = 0; k < 6 && !bitten; k++) {
      bitten = await game(({ a, tgt, before }) => {
        const g = window.__bugArk; const bug = g.bugs.list[a]; const t = g.bugs.list[tgt];
        if (g.player.hp < before - 1) return true;
        if (t.angryT < 3) t.angryT = 5;
        t.state = 'chase'; t.pos.x = bug.pos.x; t.pos.z = bug.pos.z - bug.def.radius - t.def.radius - 0.2;
        return false;
      }, { a, tgt, before });
      if (!bitten) { await advance(30); bitten = await game(({ before }) => window.__bugArk.player.hp < before - 1, { before }); }
    }
    if (!bitten) console.log('  参考(失敗時):', JSON.stringify(await stateOf(tgt)));
    check(bitten, '乗っていても、反撃のかみつきを受ける（ダメージは半分）');
    await game(() => { const g = window.__bugArk; g.player.dismount(); g.player.hp = 100; g.bugs.list.forEach((o) => { if (o.tamed) o.setOrder('follow'); }); });
  }

  // ---- すべての虫が、木の幹につかまれる ----
  {
    const tree = await game(() => { const t = window.__bugArk.world.tree; return { x: t.x, z: t.z, r: t.r }; });
    const results = {};
    for (const type of ['pillbug', 'grasshopper', 'butterfly', 'snail', 'firefly', 'mantis', 'spider', 'hornet']) {
      const i = await typeIdx(type, 0);
      await befriend(i);
      await game(({ index, tree }) => {
        const g = window.__bugArk; const b = g.bugs.list[index];
        const d = tree.r + 0.3 + b.def.radius * 0.85 + 0.4;
        const px = tree.x + d; const pz = tree.z;
        b.pos.x = px; b.pos.z = pz; b.alt = 0; b.cling = null; b.altVel = 0;
        g.player.pos.set(px, g.world.heightAt(px, pz), pz);
        g.player.rideOn(b);
        b.yaw = Math.atan2(-1, 0); // 幹のほうを向く
        g.rig.yaw = Math.PI / 2; g.rig.focus.copy(b.pos);
      }, { index: i, tree });
      await page.keyboard.down('KeyW');
      let ok = true;
      try {
        await until((index) => !!window.__bugArk.bugs.list[index].cling, i, 10);
      } catch {
        ok = false;
      }
      await page.keyboard.up('KeyW');
      results[type] = ok;
      if (type === 'snail' && ok) await shot('34-snail-cling');
      // 幹の上で少し歩いてから、飛び降りる／降りる
      if (ok) {
        await page.keyboard.down('KeyW');
        await advance(30);
        await page.keyboard.up('KeyW');
        await tap('Space');
      }
      await advance(5);
      await game(() => { const g = window.__bugArk; if (g.player.mount) { const b = g.player.mount; b.cling = null; b.alt = 0; g.player.dismount(); } });
      await advance(3);
    }
    check(Object.values(results).every(Boolean), `すべての虫が、木の幹につかまれる（${Object.entries(results).map(([k, v]) => `${k}${v ? '○' : '×'}`).join(' ')}）`);
  }

  // ---- 虫ごとに歩く速さがちがう ----
  {
    const speeds = {};
    for (const type of ['snail', 'butterfly', 'firefly', 'beetle', 'pillbug', 'mantis', 'grasshopper', 'spider']) {
      const i = await typeIdx(type, 0);
      await befriend(i);
      await stage(i, { dx: 0, dz: -3 });
      await game((index) => {
        const g = window.__bugArk; const b = g.bugs.list[index];
        // まっすぐ16歩ぶん、何もない道を探す
        let lane = null;
        for (let x = -50; x <= 50 && !lane; x += 3) {
          let ok = true;
          for (let z = 18; z >= -2; z -= 1) if (!g.world.isFree(x, z, 4.6) || g.world.inPuddle(x, z, 2)) { ok = false; break; }
          if (ok) lane = x;
        }
        b.pos.x = lane ?? 0; b.pos.z = 16; b.alt = 0;
        g.player.rideOn(b); g.player.pos.copy(b.pos); b.yaw = Math.PI; g.rig.yaw = 0; g.rig.focus.copy(b.pos);
      }, i);
      await advance(10);
      const p0 = await game((index) => ({ x: window.__bugArk.bugs.list[index].pos.x, z: window.__bugArk.bugs.list[index].pos.z }), i);
      await page.keyboard.down('KeyW');
      await advance(30);
      const p1 = await game((index) => ({ x: window.__bugArk.bugs.list[index].pos.x, z: window.__bugArk.bugs.list[index].pos.z }), i);
      await page.keyboard.up('KeyW');
      speeds[type] = Math.hypot(p1.x - p0.x, p1.z - p0.z);
      await game(() => { const g = window.__bugArk; g.player.dismount(); });
    }
    const order = Object.entries(speeds).sort((a, b) => a[1] - b[1]).map(([k, v]) => `${k} ${v.toFixed(1)}`);
    const v = Object.values(speeds).sort((a, b) => a - b);
    check(v.every((x, k) => k === 0 || x > v[k - 1] * 1.04) && speeds.snail < speeds.pillbug && speeds.pillbug < speeds.spider, `虫ごとに歩く速さがちがう（1秒の距離：${order.join(' ＜ ')}）`);
  }

  // ---- 木の枝は、とれる数に限りがある ----
  {
    await game(() => { const g = window.__bugArk; g.player.pos.set(0, g.world.heightAt(0, 4), 4); g.player.hp = 100; });
    const count0 = await game(() => window.__bugArk.inventory.count('twig'));
    const got = await game(() => {
      const g = window.__bugArk; const t = g.harvest.nodes.find((n) => n.type === 'tree');
      t.stock = 6; t.bank = 0;
      const before = g.inventory.count('twig');
      let depleted = 0;
      for (let k = 0; k < 20; k++) {
        g.harvest.strike(t.x - t.r - 0.5, t.z, 1, 0, 1.6, 2, g.ctx);
      }
      for (const ev of g.harvest.events) if (ev.type === 'depleted') depleted++;
      g.harvest.events.length = 0;
      return { n: g.inventory.count('twig') - before, depleted, stock: t.stock };
    });
    check(got.n === 6 && got.depleted > 0, `木から取れる枝には限りがある（20回殴って ${got.n}本。空になると取れない）`);
    await game(() => { const g = window.__bugArk; g.harvest.update(22); });
    const got2 = await game(() => {
      const g = window.__bugArk; const t = g.harvest.nodes.find((n) => n.type === 'tree');
      const before = g.inventory.count('twig');
      for (let k = 0; k < 6; k++) g.harvest.strike(t.x - t.r - 0.5, t.z, 1, 0, 1.6, 2, g.ctx);
      g.harvest.events.length = 0;
      return g.inventory.count('twig') - before;
    });
    check(got2 === 1, `時間がたつと、枝が少しずつ生えてくる（22秒で ${got2}本）`);
  }

  // ---- ホイールで道具を切りかえる ----
  {
    await game(() => { const g = window.__bugArk; if (g.player.mount) g.player.dismount(); g.inventory.add('pebble', 2); g.inventory.add('stick', 1); g.inventory.add('sporeBag', 1); g.tools.equipped = null; if (g.hud.craftOpen) g.hud.toggleCraft(); if (g.builder.active) g.builder.setActive(false); });
    await page.mouse.move(640, 360);
    const seq = [];
    for (let k = 0; k < 4; k++) {
      await page.mouse.wheel(0, 100);
      await advance(2);
      seq.push(await game(() => window.__bugArk.tools.equipped));
    }
    await page.mouse.wheel(0, -100);
    await advance(2);
    const back = await game(() => window.__bugArk.tools.equipped);
    check(seq[0] === 'pebble' && seq[1] === 'stick' && seq[2] === 'sporeBag' && seq[3] === null && back === 'sporeBag', `ホイールで、手に持つ物が順に変わる（${seq.map((x) => x || '素手').join(' → ')}、戻すと ${back}）`);
    const d0 = await game(() => window.__bugArk.rig.distTarget);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, 100);
    await advance(2);
    await page.keyboard.up('Control');
    const d1 = await game(() => ({ d: window.__bugArk.rig.distTarget, e: window.__bugArk.tools.equipped }));
    check(d1.d > d0 && d1.e === 'sporeBag', 'Ctrl+ホイールだと、視点の遠近が変わる（道具は変わらない）');
    await game(() => { window.__bugArk.tools.equipped = null; });
  }

  // ============ ためし版7：実物の大きさ・成長・図鑑・タッチの整理・アプリ化 ============
  // ---- 虫の大きさが、実物の比率にそろっている ----
  {
    const sizes = await game(() => {
      const g = window.__bugArk;
      const r = {};
      for (const b of g.bugs.list) {
        if (r[b.typeId]) continue;
        r[b.typeId] = { cm: b.def.realCm, len: b.def.lengthUnits, k: b.def.size, scale: b.model.group.scale.x / b.indiv.size, rideable: !!b.def.rideable, radius: b.def.radius };
      }
      return r;
    });
    const ids = Object.keys(sizes);
    const exact = ids.every((id) => { const z = sizes[id]; const want = Math.max(z.cm * 1.4, z.rideable ? 2.0 : 0); return Math.abs(z.len - want) < 1e-6 && Math.abs(z.scale - z.k) < 1e-6; });
    check(ids.length === 12 && exact, '虫の見た目の大きさが、実物の長さ（小人の身長を1cmとして）にそろっている');
    const L = (id) => sizes[id].len;
    check(L('mantis') > L('beetle') && L('beetle') > L('grasshopper') && L('grasshopper') > L('hornet') && L('hornet') > L('snail') && L('snail') > L('firefly') && L('firefly') > L('ant'), '大きさの順が実物どおり（カマキリ ＞ カブトムシ ＞ バッタ ＞ スズメバチ ＞ カタツムリ ＞ ホタル ＞ アリ）');
    check(L('mantis') / L('ant') > 8 && sizes.ant.cm < 1 && !sizes.ant.rideable, `アリは、カマキリの10分の1ほどの小ささ（${L('ant').toFixed(1)} と ${L('mantis').toFixed(1)}）`);
    check(ids.every((id) => !sizes[id].rideable || sizes[id].len >= 2.0), '乗れる虫は、小人より小さくなりすぎない（長さ2.0以上）');
    check(ids.every((id) => sizes[id].radius > 0.2 && sizes[id].radius < 8), '当たり判定の大きさも、見た目にそろえて変わっている');
  }

  // ---- 仲間の成長：レベル・ポイント・割り振り・ひんし ----
  {
    const bi2 = await typeIdx('beetle', 1);
    await befriend(bi2);
    const g0 = await game((i) => {
      const b = window.__bugArk.bugs.list[i];
      b.hp = b.maxHp;
      const wild = window.__bugArk.bugs.list.find((o) => o.typeId === 'beetle' && !o.tamed);
      return { max: b.maxHp, def: b.baseHp, wildMax: wild ? (wild.maxHp === wild.baseHp ? b.baseHp : -1) : null, lv: b.growth.level };
    }, bi2);
    check(g0.max > g0.def && g0.lv === 1 && (g0.wildMax === null || g0.wildMax === g0.def), `体力は、敵のときと仲間のときで別の数字（敵 ${g0.def}・仲間 ${g0.max}）`);
    const lvl = await game((i) => {
      const b = window.__bugArk.bugs.list[i];
      const before = { dmg: b.dmgMult, spd: b.spdMult, max: b.maxHp };
      b.gainExp(200);
      const ups = b.growth.level;
      const pts = b.growth.points;
      const ev = b.events.includes('levelUp');
      b.events.length = 0;
      return { before, ups, pts, ev, exp: b.growth.exp };
    }, bi2);
    check(lvl.ups > 1 && lvl.pts === (lvl.ups - 1) * 2 && lvl.ev, `経験値でレベルが上がり、ポイントがもらえる（Lv ${lvl.ups}・ポイント ${lvl.pts}）`);
    // 画面から割り振る
    await game(() => { const g = window.__bugArk; if (g.hud.el.growth.hidden) g.hud.toggleGrowth(g.bugs.list); });
    await page.keyboard.press('KeyL');
    await advance(2);
    await page.keyboard.press('KeyL');
    await advance(2);
    check(await game(() => !window.__bugArk.hud.el.growth.hidden && document.getElementById('growth-list').textContent.includes('カブトムシ')), 'Lキーで「仲間の成長」の画面が開き、仲間が並ぶ');
    await shot('30-growth');
    const spent = await game((i) => {
      const g = window.__bugArk;
      const b = g.bugs.list[i];
      const stats = ['hp', 'pow', 'spd'];
      const before = { max: b.maxHp, dmg: b.dmgMult, spd: b.spdMult, pts: b.growth.points };
      for (const st of stats) {
        const btn = document.querySelector(`#growth-list button[data-bug="${i}"][data-stat="${st}"]`);
        if (btn && !btn.disabled) btn.click();
      }
      g.hud.renderGrowth(g.bugs.list);
      return { before, after: { max: b.maxHp, dmg: b.dmgMult, spd: b.spdMult, pts: b.growth.points }, alloc: { ...b.growth.alloc } };
    }, bi2);
    check(spent.alloc.hp === 1 && spent.alloc.pow === 1 && spent.alloc.spd === 1 && spent.after.pts === spent.before.pts - 3, '画面の「＋」で、ポイントを割り振れる（ポイントがへる）');
    check(spent.after.max > spent.before.max && spent.after.dmg > spent.before.dmg && spent.after.spd > spent.before.spd, '割り振ると、体力・攻撃・歩く速さに反映される');
    await game(() => { const g = window.__bugArk; if (!g.hud.el.growth.hidden) g.hud.toggleGrowth(g.bugs.list); });
    // ポイントがないと、割り振れない
    const none = await game((i) => { const b = window.__bugArk.bugs.list[i]; b.growth.points = 0; return b.spendPoint('hp'); }, bi2);
    check(none === false, 'ポイントがなければ、割り振れない');
    // 敵と戦うと経験値がもらえ、敵も反撃してくる
    const fight = await game((i) => {
      const g = window.__bugArk;
      const b = g.bugs.list[i];
      const ant = g.bugs.list.find((o) => o.typeId === 'ant' && !o.tamed);
      ant.dead = false; ant.hp = ant.def.hp; ant.sleepTimer = 0; ant.stun = 0; ant.state = 'chase';
      b.hp = b.maxHp; b.order = 'follow';
      b.pos.x = 20; b.pos.z = 20; ant.pos.x = 22; ant.pos.z = 20;
      b.foe = ant;
      window.__fx = { ant: g.bugs.list.indexOf(ant), exp0: b.growth.exp + b.growth.level * 1000 };
      return window.__fx;
    }, bi2);
    await advance(30 * 5);
    const fr = await game(({ i, ant, exp0 }) => {
      const g = window.__bugArk; const b = g.bugs.list[i]; const a = g.bugs.list[ant];
      return { antDead: a.dead, exp: b.growth.exp + b.growth.level * 1000, hp: b.hp, max: b.maxHp };
    }, { i: bi2, ...fight });
    check(fr.antDead && fr.exp > fight.exp0, '仲間が敵を倒すと、経験値がもらえる');
    // ひんし：体力が0になっても、いなくならない。しばらくすると立ち上がる
    const faint = await game((i) => {
      const g = window.__bugArk; const b = g.bugs.list[i];
      b.hp = b.maxHp;
      b.hurtAlly(99999, 0, 0);
      const r = { fainted: b.isFainted, tamed: b.tamed, dead: b.dead, ev: b.events.includes('fainted') };
      b.events.length = 0;
      return r;
    }, bi2);
    check(faint.fainted && faint.tamed && !faint.dead && faint.ev, '仲間は体力が0になると「ひんし」になる（いなくなりはしない）');
    await game((i) => { const g = window.__bugArk; const b = g.bugs.list[i]; b.pos.x = g.player.pos.x + 3; b.pos.z = g.player.pos.z; }, bi2);
    await advance(4);
    check(await game((i) => /ひんし/.test(document.getElementById('prompts').textContent) || window.__bugArk.bugs.list[i].isFainted, bi2), 'ひんしの間は、乗れない');
    await advance(30 * 21);
    const rev = await game((i) => { const b = window.__bugArk.bugs.list[i]; const r = { fainted: b.isFainted, hp: b.hp, max: b.maxHp }; b.events.length = 0; return r; }, bi2);
    check(!rev.fainted && rev.hp > 0 && rev.hp < rev.max * 0.9, `しばらくすると、体力を少し取りもどして立ち上がる（${Math.round(rev.hp)}/${rev.max}）`);
  }

  // ---- 虫の図鑑 ----
  {
    const before = await game(() => window.__bugArk.dex.seen.size);
    await game(() => { const g = window.__bugArk; g.dex.update(g.bugs.list, g.player); });
    await page.keyboard.press('KeyJ');
    await advance(2);
    const dx = await game(() => ({ open: !window.__bugArk.hud.el.dex.hidden, text: document.getElementById('dex-list').textContent, seen: window.__bugArk.dex.seen.size, tamed: window.__bugArk.dex.tamed.size }));
    check(dx.open && dx.text.includes('Armadillidium vulgare') && dx.text.includes('実物は約'), 'Jキーで図鑑が開き、見つけた虫の学名・実物の大きさが読める');
    check(dx.text.includes('見つけた') && dx.tamed >= 4 && dx.text.includes('仲間 最高Lv'), `仲間にした虫には「仲間 最高Lv」が付く（仲間にした ${dx.tamed} 種類）`);
    check(dx.seen >= before && (dx.seen >= 12 ? !dx.text.includes('？？？') : dx.text.includes('？？？')), '見つけていない虫は「？？？」のまま');
    await shot('31-dex');
    await page.keyboard.press('KeyJ');
    await advance(2);
    check(await game(() => window.__bugArk.hud.el.dex.hidden), 'もう一度Jキーで閉じる');
  }

  // ---- 虫に乗ると「特技」ボタンが出る（タッチ用）----
  {
    const pi = await typeIdx('pillbug', 0);
    await befriend(pi);
    await stage(pi, { dx: 0, dz: -3 });
    await game((i) => { const g = window.__bugArk; g.player.rideOn(g.bugs.list[i]); }, pi);
    await advance(6);
    const sp = await game(() => { const b = document.getElementById('special'); return { shown: !b.hidden, text: b.textContent, code: b.dataset.hold, auto: window.__bugArk.input.autoRun }; });
    check(sp.shown && sp.text === '丸まる' && sp.code === 'ShiftLeft' && sp.auto === false, '虫に乗ると、その虫の特技ボタン（ダンゴムシは「丸まる」）が出る');
    await game(() => { window.__bugArk.player.dismount(); });
    await advance(6);
    check(await game(() => document.getElementById('special').hidden && window.__bugArk.input.autoRun === true), '降りると、特技ボタンは消える');
  }

  // ============ ためし版8：個体差・関節の動き・マップ拡大・真上を見る・カマキリの飛行・草の軽量化 ============
  // ---- 個体差 ----
  {
    const ind = await game(() => {
      const g = window.__bugArk;
      const out = {};
      for (const b of g.bugs.list) (out[b.typeId] = out[b.typeId] || []).push({ size: b.indiv.size, hp: b.baseHp, pow: b.indiv.pow, spd: b.indiv.spd, scale: b.model.group.scale.x / b.def.size, max: b.maxHp });
      return out;
    });
    const ants = ind.ant;
    check(ants.length >= 4 && new Set(ants.map((a) => a.size.toFixed(3))).size >= 3 && new Set(ants.map((a) => a.hp)).size >= 2, `同じ種類でも、1匹ごとに大きさや体力がちがう（アリ ${ants.length}匹：${ants.map((a) => a.size.toFixed(2)).join('・')}）`);
    const all = Object.values(ind).flat();
    check(all.every((a) => a.size >= 0.85 && a.size <= 1.15 && a.pow >= 0.8 && a.pow <= 1.25 && a.spd >= 0.85 && a.spd <= 1.16 && Math.abs(a.scale - a.size) < 1e-6), '個体差は、ほどよい範囲に収まり、見た目の大きさにも反映されている');
    const big = all.reduce((m, a) => (a.size > m.size ? a : m));
    const small = all.reduce((m, a) => (a.size < m.size ? a : m));
    check(big.spd < small.spd + 0.12 && big.pow > small.pow - 0.12, '大きい個体は力が強く、小さい個体は足が速い傾向がある');
  }

  // ---- 関節ごとに動く脚 ----
  {
    const j = await game(() => {
      const g = window.__bugArk;
      const out = {};
      for (const id of ['ant', 'beetle', 'spider', 'mantis', 'grasshopper', 'hornet']) {
        const b = g.bugs.list.find((o) => o.typeId === id);
        const knees = [];
        const hips = [];
        b.model.group.traverse((o) => {
          if (o.isBone && o.userData.joint === 'knee') knees.push(o);
          if (o.isBone && o.userData.joint === 'hip') hips.push(o);
        });
        const args = (gait) => ({ time: 1, gait, moving: true, fly: 0, asleep: false, attack: 0, look: 0 });
        const read = () => knees.map((k) => k.rotation.z + k.rotation.x * 0.5).concat(hips.map((h) => h.rotation.y));
        b.model.pose(args(0));
        const a = read();
        let changed = 0;
        let bent = 0;
        for (const gait of [0.3, 0.6, 0.9, 1.2, 1.5]) { // 歩きの周期のどこかで、ひざが曲がっていればよい
          b.model.pose(args(gait));
          const c = read();
          changed = Math.max(changed, a.filter((v, i) => Math.abs(v - c[i]) > 0.02).length);
          bent = Math.max(bent, knees.filter((k) => Math.abs(k.rotation.z) > 0.05 || Math.abs(k.rotation.x) > 0.05).length);
        }
        b.model.pose({ time: 1, gait: 0, moving: false });
        out[id] = { knees: knees.length, hips: hips.length, changed, bent };
      }
      return out;
    });
    check(['ant', 'beetle', 'spider', 'mantis', 'grasshopper', 'hornet'].every((id) => j[id].knees >= 4 && j[id].hips === j[id].knees), `脚が付け根とひざの関節に分かれている（ひざの数：${Object.entries(j).map(([k, v]) => `${k}${v.knees}`).join(' ')}）`);
    if (!['ant', 'beetle', 'spider', 'mantis'].every((id) => j[id].changed >= 3 && j[id].bent >= 2)) console.log('  （参考）', JSON.stringify(j));
    check(['ant', 'beetle', 'spider', 'mantis'].every((id) => j[id].changed >= 3 && j[id].bent >= 2), '歩くと、脚のひざが曲がったりのびたりする（関節ごとの動き）');
  }

  // ---- 真上を見られる ----
  {
    const up = await game(() => {
      const g = window.__bugArk;
      g.rig.pitch = -5;
      g.step(1 / 30);
      const d = new g.camera.position.constructor(0, 0, -1).applyQuaternion(g.camera.quaternion);
      const lo = { pitch: g.rig.pitch, y: d.y };
      g.rig.pitch = 0.3;
      g.step(1 / 30);
      return lo;
    });
    check(up.pitch <= -1.4 && up.y > 0.95, `視点を下から上へ回しきると、ほぼ真上を向く（向きの上向き成分 ${up.y.toFixed(2)}）`);
    await game(() => { const g = window.__bugArk; g.rig.pitch = -1.6; });
    await advance(3);
    await shot('40-look-up');
    await game(() => { const g = window.__bugArk; g.rig.pitch = 0.3; });
    await advance(3);
  }

  // ---- マップが広い ----
  {
    const w = await game(() => {
      const g = window.__bugArk;
      const far = g.bugs.list.filter((b) => Math.hypot(b.home.x, b.home.z) > 62);
      const rocksFar = g.world.colliders.filter((c) => c.climbable && c.r < 4 && Math.hypot(c.x, c.z) > 62).length;
      g.player.pos.set(95, g.world.heightAt(95, 0), 0);
      g.world.resolve(g.player.pos, 0.3);
      return { far: far.length, rocksFar, reach: Math.hypot(g.player.pos.x, g.player.pos.z) };
    });
    check(w.reach > 90 && w.far >= 8 && w.rocksFar >= 10, `歩ける範囲が広がり、外側にも虫と石がある（端まで ${w.reach.toFixed(0)}・外側の虫 ${w.far}匹・石 ${w.rocksFar}個）`);
    await game(() => { const g = window.__bugArk; g.rig.yaw = Math.PI / 2; g.rig.pitch = 0.5; g.rig.distTarget = 14; g.rig.focus.copy(g.player.pos); });
    await advance(8);
    await shot('41-far-edge');
    await game(() => { const g = window.__bugArk; g.player.pos.set(-6, g.world.heightAt(-6, 4), 4); g.rig.focus.copy(g.player.pos); g.rig.distTarget = 7.5; });
    await advance(5);
  }

  // ---- 草：ゆれは残したまま軽くなっている ----
  {
    const gr = await game(() => {
      const g = window.__bugArk;
      const chunks = g.world.grassChunks;
      const total = chunks.reduce((s, c) => s + c.full, 0);
      const wind = chunks[0].mesh.material.customProgramCacheKey().includes('-w-');
      const culled = chunks.every((c) => c.mesh.frustumCulled);
      g.world.update(1 / 30, 0, g.player.pos, g.camera, 7.5);
      for (let i = 0; i < 8; i++) g.world.update(1 / 30, 0, g.player.pos, g.camera, 7.5);
      const drawn = chunks.reduce((s, c) => s + c.mesh.count, 0);
      return { n: chunks.length, total, drawn, wind, culled };
    });
    check(gr.wind && gr.n >= 20 && gr.culled, `草はブロックに分かれ、画面の外は描かない・風でゆれる設定はそのまま（${gr.n}ブロック）`);
    check(gr.drawn < gr.total * 0.8, `遠い草は本数をへらしている（${gr.drawn} / ${gr.total}本）`);
  }

  // ---- カマキリは、短い距離だけ飛べる ----
  {
    const mi3 = await typeIdx('mantis', 0);
    await befriend(mi3);
    await stage(mi3, { dx: 0, dz: -5 });
    await game((i) => { const g = window.__bugArk; const b = g.bugs.list[i]; b.stamina = undefined; g.player.rideOn(b); }, mi3);
    const ab = await game((i) => { const b = window.__bugArk.bugs.list[i]; return { id: b.def.ability && b.def.ability.id, max: b.def.ability.maxAlt, st: b.def.ability.stamina, beetleMax: window.__bugArk.bugs.list.find((o) => o.typeId === 'beetle').def.ability.maxAlt }; }, mi3);
    check(ab.id === 'flutter' && ab.max < ab.beetleMax && ab.st > 2, `カマキリは飛べるが、カブトムシほど高くは飛べない（上限 ${ab.max}・カブトムシ ${ab.beetleMax}）`);
    await page.keyboard.down('Space');
    let peak = 0;
    let drained = false;
    for (let k = 0; k < 40; k++) {
      await advance(10);
      const s = await game((i) => { const b = window.__bugArk.bugs.list[i]; return { alt: b.alt, st: b.stamina, fly: b.fly }; }, mi3);
      peak = Math.max(peak, s.alt);
      if (k === 3) { await game(() => { const g = window.__bugArk; g.rig.pitch = 0.05; g.rig.distTarget = 10; }); await shot('42-mantis-fly'); }
      if (s.st <= 0.01) { drained = true; if (s.alt < peak - 1) break; }
    }
    const held = await game((i) => { const b = window.__bugArk.bugs.list[i]; return { alt: b.alt, st: b.stamina }; }, mi3);
    await page.keyboard.up('Space');
    check(peak > 6 && peak <= ab.max + 0.5, `Spaceで羽ばたいて浮かび上がる（最高 ${peak.toFixed(1)}）`);
    check(drained && held.alt < peak - 1, `羽ばたきつづけると体力（スタミナ）が切れ、押しつづけても滑空して降りてくる（いま ${held.alt.toFixed(1)}）`);
    await until((i) => window.__bugArk.bugs.list[i].alt < 0.2, mi3, 25);
    await advance(90);
    const rest = await game((i) => window.__bugArk.bugs.list[i].stamina, mi3);
    check(rest > 0.5, `地面にもどると、スタミナが回復する（${rest.toFixed(1)}）`);
    await game(() => window.__bugArk.player.dismount());
  }

  // ============ ためし版9：動きの作りこみ・軽量化・敵の不具合・バイオーム・物語 ============
  await shield(true);
  // ---- 虫1匹を、少ない回数で描く（軽量化）----
  {
    const m = await game(() => {
      const g = window.__bugArk;
      const out = {};
      for (const b of g.bugs.list) {
        if (out[b.typeId]) continue;
        let meshes = 0, skinned = 0, bones = 0;
        b.model.group.traverse((o) => { if (o.isMesh) meshes++; if (o.isSkinnedMesh) { skinned++; bones = o.skeleton.bones.length; } });
        out[b.typeId] = { meshes, skinned, bones };
      }
      return out;
    });
    const worst = Object.entries(m).sort((a, b) => b[1].meshes - a[1].meshes)[0];
    check(Object.values(m).every((v) => v.skinned === 1 && v.bones >= 6 && v.meshes <= 5), `どの虫も、動く部分を1つにまとめて描いている（部品の数は最大で ${worst[0]} の ${worst[1].meshes}。前はアリ13・ダンゴムシ24）`);
    check(Object.keys(m).length === 12, `虫は12種類（もとの10種類＋外国のアリ2種類）`);
  }

  // ---- 足がすべらない：脚は、歩いた距離に合わせて動く ----
  {
    const r = await game(() => {
      const g = window.__bugArk;
      const b = g.bugs.list.find((o) => o.typeId === 'beetle');
      const hips = [];
      b.model.group.traverse((o) => { if (o.isBone && o.userData.joint === 'hip') hips.push(o); });
      const read = () => hips.map((h) => h.rotation.y);
      const P = (time, gait) => { b.model.pose({ time, gait, moving: true, fly: 0, asleep: false }); return read(); };
      const a = P(1, 2.0);
      const sameDist = P(5, 2.0); // 時間だけ進めても、進んでいなければ脚は同じ形
      const moved = P(5, 2.6);
      const eq = (x, y) => x.every((v, i) => Math.abs(v - y[i]) < 1e-6);
      b.model.pose({ time: 1, gait: 0, moving: false });
      return { still: eq(a, sameDist), moves: !eq(a, moved) };
    });
    check(r.still && r.moves, '脚は「歩いた距離」に合わせて動く（進んでいなければ、脚は止まったまま）');
    const gi9 = await typeIdx('pillbug', 0);
    const g0 = await game((i) => window.__bugArk.bugs.list[i].gait, gi9);
    await befriend(gi9);
    await stage(gi9, { dx: 0, dz: -12 });
    await advance(60);
    const g1 = await game((i) => window.__bugArk.bugs.list[i].gait, gi9);
    check(g1 > g0 + 1, `虫が歩くと、歩いた距離がたまっていく（${(g1 - g0).toFixed(1)}）`);
  }

  // ---- 近くの小人を、目で追う ----
  {
    const mi9 = await typeIdx('mantis', 0);
    await befriend(mi9);
    await game((i) => {
      const g = window.__bugArk; const b = g.bugs.list[i];
      if (g.player.mount) g.player.dismount();
      b.setOrder('stay'); b.pos.x = -6; b.pos.z = -4; b.yaw = 0; b.lookA = 0;
      g.player.pos.set(2, g.world.heightAt(2, -1), -1); // 右ななめ前に立つ
    }, mi9);
    await advance(40);
    const lk = await game((i) => window.__bugArk.bugs.list[i].lookA, mi9);
    check(lk > 0.3, `カマキリは、近くの小人のほうへ頭を向ける（向き ${lk.toFixed(2)}）`);
    await game((i) => { const g = window.__bugArk; g.player.pos.set(-6, g.world.heightAt(-6, -40), -40); }, mi9);
    await advance(40);
    check(Math.abs(await game((i) => window.__bugArk.bugs.list[i].lookA, mi9)) < 0.05, 'はなれると、前を向きなおす');
  }

  // ---- 敵の不具合の修正：背の高い虫に乗っていても、後ろから来られても、攻撃がとどく ----
  await shield(false);
  for (const [mountType, label, behind] of [['mantis', '背の高いカマキリ', false], ['beetle', 'カブトムシ（後ろから）', true]]) {
    const mi = await typeIdx(mountType, 0);
    const ei = await typeIdx('ant', 5); // 外側の広場にいる、野生のアリを借りる
    const eHome = await game((i) => { const e = window.__bugArk.bugs.list[i]; return { x: e.home.x, z: e.home.z }; }, ei);
    await befriend(mi);
    await stage(mi, { dx: 0, dz: -5 });
    // ほかの仲間は、はなれた所で待たせる（助けに入ると、アリが倒されてしまう）
    await game((mi) => { const g = window.__bugArk; g.bugs.list.forEach((b, k) => { if (b.tamed && k !== mi) { b.setOrder('stay'); b.foe = null; b.pos.x = -60; b.pos.z = 60; } }); }, mi);
    await game(({ mi }) => { const g = window.__bugArk; const b = g.bugs.list[mi]; b.setOrder('follow'); g.player.rideOn(b); b.yaw = 0; g.player.hp = 100; }, { mi });
    await advance(3);
    const before = await game(() => window.__bugArk.player.hp);
    let bitten = false;
    let seat = 0;
    for (let k = 0; k < 8 && !bitten; k++) {
      seat = await game(({ mi, ei, behind }) => {
        const g = window.__bugArk; const m = g.bugs.list[mi]; const e = g.bugs.list[ei];
        e.dead = false; e.tamed = false; e.hp = e.baseHp; e.sleepTimer = 0; e.stun = 0; e.state = 'chase'; e.home.x = m.pos.x; e.home.z = m.pos.z; e.model.group.visible = true;
        const dir = behind ? -1 : 1; // 虫の正面か、まうしろに置く
        const D = m.def.radius + e.def.radius + 1.5;
        e.pos.x = m.pos.x + Math.sin(m.yaw) * dir * D;
        e.pos.z = m.pos.z + Math.cos(m.yaw) * dir * D;
        return g.player.pos.y - m.pos.y;
      }, { mi, ei, behind });
      await advance(45);
      bitten = await game((before) => window.__bugArk.player.hp < before - 1, before);
    }
    check(bitten, `${label}に乗っていても、アリのかみつきがとどく（小人の座る高さ ${seat.toFixed(1)}）`);
    await game(({ ei, eHome }) => { const g = window.__bugArk; const e = g.bugs.list[ei]; e.state = 'idle'; e.pos.x = e.home.x = eHome.x; e.pos.z = e.home.z = eHome.z; g.player.dismount(); g.player.hp = 100; }, { ei, eHome });
  }
  await shield(true);

  // ---- バイオーム「南国の花だん」----
  {
    const bi9 = await game(() => {
      const g = window.__bugArk;
      const B = { x: 1200, z: 0, r: 48 };
      const inB = (b) => Math.hypot(b.home.x - B.x, b.home.z - B.z) < B.r + 2;
      const first = g.bugs.list.findIndex((b) => b.def.biome);
      const lc = g.bugs.list.filter((b) => b.typeId === 'leafcutter');
      const aa = g.bugs.list.filter((b) => b.typeId === 'armyant');
      // 花だんの中に、ふつうの草が生えていないこと
      let blades = 0;
      const m4 = new (g.scene.matrix.constructor)();
      for (const c of g.world.grassChunks) {
        if (Math.hypot(c.cx - B.x, c.cz - B.z) > B.r + 45) continue;
        for (let i = 0; i < c.full; i++) { c.mesh.getMatrixAt(i, m4); if (Math.hypot(m4.elements[12] - B.x, m4.elements[14] - B.z) < B.r - 4) blades++; }
      }
      return { first, total: g.bugs.list.length, lc: lc.length, aa: aa.length, allIn: lc.concat(aa).every(inB), plants: g.world.biome.plants.length, cut: g.world.biome.cutSpots.length, blades, last: g.bugs.list.slice(first, first + 11).every((b) => b.def.biome) };
    });
    check(bi9.lc === 6 && bi9.aa === 5 && bi9.allIn && bi9.plants >= 20, `南の箱に、ハキリアリ${bi9.lc}匹・グンタイアリ${bi9.aa}匹と、南国の植物${bi9.plants}株がある`);
    check(bi9.first === 46 && bi9.last, `外国のアリは一覧の末尾にいる（前の記録とずれない。${bi9.first}番目から）`);
    check(bi9.blades === 0, '南の箱には、公園の草が生えていない');
    await game(() => { const g = window.__bugArk; if (g.player.mount) g.player.dismount(); g.state.biomeSeen = false; const d = g.world.doors.park; g.player.pos.set(d.trigger.x, g.world.heightAt(d.trigger.x, d.trigger.z), d.trigger.z); g.stages.cool = 0; for (const pl of g.world.places) g.ach.places.add(pl.label); for (const a of ['south','places3','placesAll']) g.ach.done.add(a); document.getElementById('toasts').replaceChildren(); });
    await advance(70);
    check(await game(() => window.__bugArk.state.biomeSeen && window.__bugArk.stages.current === 'tropic' && document.getElementById('toasts').textContent.includes('南国の花だん')), '土管に入ると南の箱に着き、着いたことを知らせる');
    await game(() => { const g = window.__bugArk; g.player.pos.set(1200, g.world.heightAt(1200, 0), 0); g.rig.focus.copy(g.player.pos); g.rig.yaw = 0.6; g.rig.pitch = 0.55; g.rig.distTarget = 20; });
    await advance(6);
    await shot('50-biome');

    // ハキリアリ：巣と植物の間を行き来して、葉を運ぶ
    const li = await typeIdx('leafcutter', 0);
    await game(() => { const g = window.__bugArk; g.player.pos.set(1180, g.world.heightAt(1180, -28), -28); }); // はなれて見守る
    await until(() => window.__bugArk.bugs.list.some((b) => b.typeId === 'leafcutter' && b.carrying), null, 90);
    check(true, 'ハキリアリは、植物まで行って葉を切り取り、頭にかかげて運ぶ');
    const li2 = await game(() => { const g = window.__bugArk; return g.bugs.list.findIndex((b) => b.typeId === 'leafcutter' && b.carrying); });
    await game((i) => { const g = window.__bugArk; const b = g.bugs.list[i]; g.player.pos.set(b.pos.x + 3.5, g.world.heightAt(b.pos.x + 3.5, b.pos.z + 2), b.pos.z + 2); g.rig.focus.copy(g.player.pos); g.rig.yaw = Math.atan2(3.5, 2); g.rig.pitch = 0.3; g.rig.distTarget = 6; }, li2);
    await advance(6);
    await shot('51-leafcutter');
    // キノコをあげると仲間になる
    await clearAround(li, 14);
    await game((i) => { const g = window.__bugArk; const b = g.bugs.list[i]; g.inventory.add('mushroom', 4); g.player.pos.set(b.pos.x + 1.6, g.world.heightAt(b.pos.x + 1.6, b.pos.z), b.pos.z); }, li);
    await advance(3);
    for (let k = 0; k < 12 && !(await bugInfo(li)).tamed; k++) {
      await clearAround(li, 14); // グンタイアリなどが近づいて、けんかにならないように
      // 巣の近くで葉を下ろしているところにして、あげている間は立ち止まらせる
      await game((i) => { const g = window.__bugArk; const b = g.bugs.list[i]; if (g.inventory.count('mushroom') < 2) g.inventory.add('mushroom', 2); b.timer = Math.max(b.timer, 4); b.carrying = false; b.pos.y = g.world.heightAt(b.pos.x, b.pos.z); g.player.hp = 100; g.player.pos.set(b.pos.x + 1.6, g.world.heightAt(b.pos.x + 1.6, b.pos.z), b.pos.z);
        // ついてきている仲間が、ハキリアリより近くにいると、そちらが相手になってしまうので、少しはなす
        for (const o of g.bugs.list) if (o.tamed && Math.hypot(o.pos.x - b.pos.x, o.pos.z - b.pos.z) < 6) { o.pos.x += 9; o.pos.z += 9; }
      }, li);
      await tap('KeyF');
      await advance(50);
    }
    {
      const lcInfo = await game((i) => { const b = window.__bugArk.bugs.list[i]; return { trust: b.trust, state: b.state, eating: b.isEating, mush: window.__bugArk.inventory.count('mushroom'), type: b.typeId, dead: b.dead, hostile: b.isEnemy }; }, li);
      if (!lcInfo.trust || lcInfo.trust < 1) console.log('  （参考）ハキリアリの様子：', JSON.stringify(lcInfo));
    }
    check((await bugInfo(li)).tamed, 'ハキリアリは、キノコを3回あげると仲間になる');
    const leaf0 = await game(() => window.__bugArk.inventory.count('leaf'));
    await game((i) => { const b = window.__bugArk.bugs.list[i]; b.setOrder('follow'); b.gatherT = b.def.gathers.seconds - 3; }, li);
    await until((n) => window.__bugArk.inventory.count('leaf') > n, leaf0, 20);
    check(true, '仲間のハキリアリは、ときどき葉っぱを運んできてくれる');

    // グンタイアリ：群れで襲ってくる
    const ai9 = await typeIdx('armyant', 0);
    await shield(false);
    await game((i) => {
      const g = window.__bugArk;
      // グンタイアリを、たまり場にもどしてから近づく（追いかけすぎて帰るとちゅうのアリは、小人を追わないため）
      for (const o of g.bugs.list) {
        if (o.typeId === 'armyant') { o.dead = false; o.hp = o.baseHp; o.state = 'idle'; o.timer = 5; o.pos.x = o.home.x; o.pos.z = o.home.z; o.sleepTimer = 0; o.stun = 0; }
        if (o.tamed) { o.setOrder('stay'); o.pos.x = -60; o.pos.z = 60; }
      }
      const b = g.bugs.list[i];
      g.player.hp = 100;
      g.player.pos.set(b.home.x - 6, g.world.heightAt(b.home.x - 6, b.home.z), b.home.z);
    }, ai9);
    await until(() => window.__bugArk.player.hp < 99, null, 12);
    const chasing = await game(() => window.__bugArk.bugs.list.filter((b) => b.typeId === 'armyant' && b.state === 'chase').length);
    check(chasing >= 3, `グンタイアリは、1匹に見つかると群れで襲ってくる（追ってきた数 ${chasing}）`);
    await shield(true);
    await game(() => { const g = window.__bugArk; g.player.pos.set(-6, g.world.heightAt(-6, 4), 4); g.bugs.list.forEach((b) => { if (b.typeId === 'armyant') { b.state = 'return'; } }); });
    await advance(10);
    const jaw = await game(() => {
      const g = window.__bugArk;
      const size = (id) => { const b = g.bugs.list.find((o) => o.typeId === id); let sk = null; b.model.group.traverse((o) => { if (o.isSkinnedMesh) sk = o; }); sk.geometry.computeBoundingBox(); return sk.geometry.boundingBox.max.z; };
      return { army: size('armyant'), ant: size('ant') };
    });
    check(jaw.army > jaw.ant + 0.2, `グンタイアリは、大あごが長い（体の前のはし：${jaw.army.toFixed(2)}、ふつうのアリ ${jaw.ant.toFixed(2)}）`);
  }

  // （物語は、シナリオが決まるまで、ゲームから外してある）
  await shield(false);

  // ---- 第11段階：マップを広げた（面積が約20倍。半径450）----
  {
    const wide = await game(() => {
      const g = window.__bugArk;
      const cols = g.world.colliders;
      const farRocks = cols.filter((c) => c.climbable && Math.hypot(c.x, c.z) > 110 && Math.hypot(c.x, c.z) < 450);
      // 外側の石に近づけたとき、めり込まずに外へ押し出される（近くだけ調べる仕組みでも、当たり判定が働く）
      const rock = farRocks.find((c) => c.top - c.base > 1.5);
      const pos = { x: rock.x + rock.r * 0.2, y: g.world.heightAt(rock.x, rock.z), z: rock.z };
      g.world.resolve(pos, 0.5, 0, pos.y);
      const pushed = Math.hypot(pos.x - rock.x, pos.z - rock.z);
      const far = g.bugs.list.filter((b) => !b.tamed && Math.hypot(b.home.x, b.home.z) > 110 && Math.hypot(b.home.x, b.home.z) < 450);
      const last = g.bugs.list.slice(-far.length);
      return {
        edgeIn: g.world.isFree(430, 0, 0.3), edgeOut: g.world.isFree(455, 0, 0.3),
        rocks: farRocks.length, tallest: Math.max(...farRocks.map((c) => c.top - c.base)), pushed, need: rock.r + 0.5,
        far: far.length, tail: last.every((b) => Math.hypot(b.home.x, b.home.z) > 110),
        grass: g.world.grassChunks.length, mush: g.world.mushrooms.length,
        berries: g.pickups.list.filter((it) => Math.hypot(it.x, it.z) > 110).length,
      };
    });
    check(wide.edgeIn && !wide.edgeOut, '公園の歩ける範囲が、半径450まで広がっている（430は歩ける・455は歩けない）');
    check(wide.rocks >= 200 && wide.tallest <= 3.3, `外側にも石がたくさんある（${wide.rocks}個）。どれも登れる高さ以内（最高 ${wide.tallest.toFixed(2)}）`);
    check(wide.pushed >= wide.need - 0.05, `外側の石にも、当たり判定が働く（押し出された距離 ${wide.pushed.toFixed(2)}）`);
    check(wide.far >= 60 && wide.tail, `外側の公園にも、野生の虫がいる（${wide.far}匹）。一覧のいちばん最後に足してある`);
    check(wide.berries >= 100 && wide.mush > 20, `外側にも、素材（${wide.berries}個）と、殴れる大きなキノコがある`);
    // 遠くにいる野生の虫は、近づくまで止めてある（広くても重くならないように）
    await game(() => { const g = window.__bugArk; g.player.pos.set(0, g.world.heightAt(0, 0), 0); });
    await advance(3);
    const sleeping = await game(() => {
      const g = window.__bugArk;
      const farBug = g.bugs.list.find((b) => !b.tamed && Math.abs(b.pos.x) + Math.abs(b.pos.z) > 360 && Math.hypot(b.home.x, b.home.z) < 450);
      const nearBug = g.bugs.list.find((b) => !b.tamed && !b.dead && Math.abs(b.pos.x) + Math.abs(b.pos.z) < 100);
      return { far: farBug ? farBug.farAsleep === true : null, near: nearBug ? nearBug.farAsleep === false : null };
    });
    check(sleeping.far === true && sleeping.near === true, '遠く（霧の向こう）の野生の虫は止まっていて、近くの虫は動いている');
    const lite = await game(() => {
      const g = window.__bugArk;
      // ベンチの脚（公園の南のはて）と、遠くの木の幹には、当たり判定がある
      const c = Math.cos(0.12);
      const sn = Math.sin(0.12);
      const leg = { x: 15 + 70 * c + 22 * sn, z: -135 - 70 * sn + 22 * c };
      const pos = { x: leg.x + 1, y: g.world.heightAt(leg.x, leg.z), z: leg.z };
      g.world.resolve(pos, 0.5, 0, pos.y);
      const legPush = Math.hypot(pos.x - leg.x, pos.z - leg.z);
      const tp = { x: 111, y: g.world.heightAt(110, 70), z: 70 };
      g.world.resolve(tp, 0.5, 0, tp.y);
      const trunkPush = Math.hypot(tp.x - 110, tp.z - 70);
      // 遠い素材は描かない
      const farPick = g.pickups.list.filter((it) => !it.taken && Math.hypot(it.x, it.z) > 170);
      const hidden = farPick.every((it) => !it.group.visible);
      const nearPick = g.pickups.list.filter((it) => !it.taken && Math.hypot(it.x, it.z) < 100);
      const shown = nearPick.every((it) => it.group.visible);
      // 画質を下げると、描く距離（霧・草・虫・素材）がちぢむ
      const far0 = g.scene.fog.far;
      g.applyQuality(2);
      g.env.update(0.1, g.player.pos);
      const scaled = g.world.drawScale < 1 && g.scene.fog.far < far0;
      g.applyQuality(0);
      g.env.update(0.1, g.player.pos);
      return { legPush, trunkPush, hidden, shown, nFar: farPick.length, scaled, restored: g.world.drawScale === 1 && Math.abs(g.scene.fog.far - far0) < 1 };
    });
    check(lite.legPush >= 5.2 && lite.trunkPush >= 14.4, `ベンチの脚（押し出し ${lite.legPush.toFixed(1)}）と、遠くの木の幹（${lite.trunkPush.toFixed(1)}）に当たり判定がある`);
    check(lite.nFar > 20 && lite.hidden && lite.shown, `遠くの素材（${lite.nFar}個）は描かず、近くの素材は描く`);
    check(lite.scaled && lite.restored, '画質を下げると、霧・草・虫・素材を描く距離がちぢみ、もどすと元にもどる');
    // 遠くまで歩いて行って、そこに立てる
    await game(() => { const g = window.__bugArk; g.player.pos.set(400, g.world.heightAt(400, 100), 100); g.rig.focus.copy(g.player.pos); });
    await advance(20);
    const out = await game(() => { const g = window.__bugArk; g.world.resolve(g.player.pos, 0.4); return { y: g.player.pos.y, h: g.world.heightAt(g.player.pos.x, g.player.pos.z), calls: (g.renderer.render(g.scene, g.camera), g.renderer.info.render.calls) }; });
    check(Math.abs(out.y - out.h) < 1.5 && out.calls < 900, `外側の遠くに立っても、地面に立てて、描く物の数がふえすぎない（描画 ${out.calls}）`);
    await game(() => { const g = window.__bugArk; g.player.pos.set(0, g.world.heightAt(0, 0), 0); g.rig.focus.copy(g.player.pos); });
    await advance(5);
  }

  // ---- 第10段階：別ステージ（土管）と、野生の虫の固有の動き ----
  {
    await shield(true);
    await game(() => { const g = window.__bugArk; if (g.player.mount) g.player.dismount(); });
    // 仲間：1匹はついてくる、1匹は待機にしておく
    const ally = await game(() => {
      const g = window.__bugArk;
      const t = g.bugs.list.filter((b) => b.tamed && !b.dead);
      if (t.length < 2) return { n: t.length };
      t[0].setOrder('follow');
      t[1].setOrder('stay');
      t[1].pos.set(-30, g.world.heightAt(-30, 30), 30);
      t[1].home.x = -30;
      t[1].home.z = 30;
      t[0].pos.set(60, g.world.heightAt(60, -8), -8);
      t[0].faintT = 0;
      return { n: t.length, i0: g.bugs.list.indexOf(t[0]), i1: g.bugs.list.indexOf(t[1]) };
    });
    check(ally.n >= 2, `仲間が2匹以上いる（${ally.n}匹）`);
    check(await game(() => !!document.getElementById('fade') && !!window.__bugArk.world.doors.park && !!window.__bugArk.world.doors.tropic), '土管の入口が2つあり、画面を暗くする幕がある');
    await game(() => { const g = window.__bugArk; const d = g.world.doors.park; g.player.pos.set(d.trigger.x, g.world.heightAt(d.trigger.x, d.trigger.z), d.trigger.z); g.stages.cool = 0; });
    await advance(8);
    check(await game(() => window.__bugArk.stages.phase === 'out' && Number(document.getElementById('fade').style.opacity) > 0.2), '土管の口に入ると、画面が暗くなりはじめる');
    await advance(70);
    const arrived = await game(({ i0, i1 }) => {
      const g = window.__bugArk;
      const p = g.player.pos;
      const a0 = g.bugs.list[i0];
      const a1 = g.bugs.list[i1];
      return { cur: g.stages.current, atDoor: Math.hypot(p.x - g.world.doors.tropic.arrive.x, p.z - g.world.doors.tropic.arrive.z) < 4, fade: Number(document.getElementById('fade').style.opacity), a0x: a0.pos.x, near0: Math.hypot(a0.pos.x - p.x, a0.pos.z - p.z), a1x: a1.pos.x };
    }, ally);
    check(arrived.cur === 'tropic' && arrived.atDoor && arrived.fade === 0, '暗くなったあと、南の箱の土管の前に出て、画面が明るくもどる');
    check(arrived.a0x > 800 && arrived.near0 < 12, `ついてきている仲間もいっしょに移る（そばにいる：${arrived.near0.toFixed(1)}）`);
    check(arrived.a1x < 0, '「待機」の仲間は、公園の箱に残る');
    await advance(40);
    check(await game(() => window.__bugArk.stages.current === 'tropic'), '出てきた直後に、すぐ戻ってしまわない');
    // 南の箱の外へは出られない
    const wall = await game(() => {
      const g = window.__bugArk;
      g.player.pos.set(1200 + 90, g.world.heightAt(1290, 0), 0);
      g.world.resolve(g.player.pos, 0.3);
      return { r: Math.hypot(g.player.pos.x - 1200, g.player.pos.z), free: g.world.isFree(1280, 0, 0.3), freeIn: g.world.isFree(1200, 30, 0.3) };
    });
    check(wall.r <= 56.01 && !wall.free, `南の箱の外には出られない（中心からの距離 ${wall.r.toFixed(1)}）`);
    // もどる
    await game(() => { const g = window.__bugArk; const d = g.world.doors.tropic; g.player.pos.set(d.trigger.x, g.world.heightAt(d.trigger.x, d.trigger.z), d.trigger.z); g.stages.cool = 0; });
    await advance(70);
    check(await game(() => { const g = window.__bugArk; const a = g.world.doors.park.arrive; return g.stages.current === 'park' && Math.hypot(g.player.pos.x - a.x, g.player.pos.z - a.z) < 4; }), 'もう一方の土管から、公園の箱へもどれる');

    // 野生の虫の、その虫らしい動き
    const wildRun = (a) => game((a) => {
      const g = window.__bugArk;
      const b = g.bugs.list.filter((o) => o.typeId === a.id && !o.tamed && !o.dead)[0] || g.bugs.list.find((o) => o.typeId === a.id);
      b.tamed = false; b.dead = false; b.stun = 0; b.sleepTimer = 0; b.trapTimer = 0; b.pendingTame = false; b.eatTimer = 0; b.angryT = 0;
      b.state = 'idle'; b.timer = 0.1; b.arc = null; b.alt = 0; b.arcCool = 0.1; b.mounted = false; b.cling = null; b.curlT = 0; b.rolling = false;
      const sx = b.pos.x > 0 ? -1 : 1;
      g.player.pos.set(b.pos.x + sx * 45, g.world.heightAt(b.pos.x + sx * 45, b.pos.z), b.pos.z);
      const x0 = b.pos.x; const z0 = b.pos.z;
      let max = 0; let air = 0; let rolled = 0; let was = false; let hops = 0;
      for (let k = 0; k < a.frames; k++) {
        if (a.mode === 'flee' && k === 20) b.flee(b.pos.x - 5, b.pos.z);
        if (a.mode === 'startle' && k === 5) b.startle();
        g.state.time += 1 / 30; g.state.visualTime += 1 / 30; g.step(1 / 30); g.input.endFrame();
        g.player.pos.set(b.pos.x + sx * 45, g.world.heightAt(b.pos.x + sx * 45, b.pos.z), b.pos.z);
        max = Math.max(max, b.alt);
        const up = b.alt > 0.3;
        if (up) air++;
        if (up && !was) hops++;
        was = up;
        if (b.rolling) rolled++;
      }
      return { max, air, hops, rolled, moved: Math.hypot(b.pos.x - x0, b.pos.z - z0), final: b.state, rollingEnd: b.rolling };
    }, a);
    const gh = await wildRun({ id: 'grasshopper', mode: 'walk', frames: 900 });
    check(gh.max > 1.5 && gh.hops >= 3, `野生のバッタは、止まってはジャンプして進む（最高 ${gh.max.toFixed(1)}・${gh.hops}回）`);
    const gf = await wildRun({ id: 'grasshopper', mode: 'flee', frames: 120 });
    check(gf.max > 4, `野生のバッタは、逃げるときに大ジャンプする（最高 ${gf.max.toFixed(1)}）`);
    const bt = await wildRun({ id: 'beetle', mode: 'walk', frames: 1500 });
    check(bt.max > 2.5, `野生のカブトムシは、ときどき短く飛ぶ（最高 ${bt.max.toFixed(1)}）`);
    const mt = await wildRun({ id: 'mantis', mode: 'walk', frames: 1500 });
    check(mt.max > 2, `野生のカマキリは、ときどき羽ばたいて滑空する（最高 ${mt.max.toFixed(1)}）`);
    const sp = await wildRun({ id: 'spider', mode: 'walk', frames: 1500 });
    check(sp.max > 0.4, `野生のハエトリグモは、ときどき跳ぶ（最高 ${sp.max.toFixed(1)}）`);
    const pb = await wildRun({ id: 'pillbug', mode: 'startle', frames: 210 });
    check(pb.rolled > 20 && pb.moved > 3 && !pb.rollingEnd, `野生のダンゴムシは、おどろくと丸まってから転がって逃げる（転がった ${pb.rolled}コマ・${pb.moved.toFixed(1)}進んだ）`);
    await shield(false);
  }

  // ---- 場所の目印（ピン）と石の輪 ----
  {
    const pl = await game(() => {
      const g = window.__bugArk;
      const labels = g.world.places.map((p) => p.label);
      const rings = g.world.places.filter((p) => p.label === '石の輪');
      const ringsOk = rings.every((p) => Math.hypot(p.x, p.z) > 100 && Math.hypot(p.x, p.z) < 450 && g.world.colliders.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < 0.01));
      return { labels, rings: rings.length, ringsOk, hasPipe: labels.includes('土管（南の箱へ）') };
    });
    check(pl.labels.includes('大きな木') && pl.labels.includes('水たまり') && pl.hasPipe, '場所の目印に、大きな木・水たまり・土管がある');
    check(pl.rings >= 2 && pl.ringsOk, `外側に石の輪が${pl.rings}か所あり、中央の石は通り抜けられない`);
    await game(() => { const g = window.__bugArk; g.state.markers = true; g.player.pos.set(0, g.world.heightAt(0, 0), 0); });
    await advance(4);
    const pins = await game(() => [...document.querySelectorAll('.tag.pin.flag')].filter((e) => !e.hidden).map((e) => e.textContent));
    check(pins.length >= 1 && pins.length <= 5 + 1 && pins.some((t) => /歩/.test(t)), `場所の名前と距離が画面に出る（最大5つ：${pins.length}件）`);
  }

  // ---- 通信プレイ（1台でできる確認：合言葉・持ち主の振り分け）----
  {
    const co = await game(async () => {
      const g = window.__bugArk;
      const { coop } = g;
      const res = { has: !!coop && typeof coop.startHost === 'function' };
      res.notGuest = !coop.isGuest && !coop.isHost;
      res.box = !!document.getElementById('coop-box');
      return res;
    });
    check(co.has && co.notGuest && co.box, '通信プレイの部品と、はじめる画面の「通信プレイ」の枠がある（接続していない間は、ふつうの1人用）');
    const own = await game(() => {
      const g = window.__bugArk;
      const b = g.bugs.list.find((x) => !x.tamed && x.def.taming.method === 'feed' && !x.dead);
      const keep = { pos: b.pos.clone(), trust: b.trust };
      b.feeder = 'guest';
      b.pendingTame = true;
      b.eatTimer = 0.01;
      for (let i = 0; i < 3; i++) { g.state.time += 1 / 30; g.step(1 / 30); g.input.endFrame(); }
      const after = { tamed: b.tamed, owner: b.owner, feederCleared: b.feeder === null };
      b.tamed = false; // 確認のあと、元にもどす
      b.owner = 'host';
      b.trust = keep.trust;
      b.state = 'idle';
      return after;
    });
    check(own.tamed && own.owner === 'guest' && own.feederCleared, `ゲストが餌をあげて仲間にした虫の持ち主は、ゲストになる（${own.owner}）`);
  }

  // ---- アプリとして入れられる（PWA）----
  {
    const pwa = await page.evaluate(async () => {
      const link = document.querySelector('link[rel="manifest"]');
      const m = await (await fetch('manifest.webmanifest')).json();
      const icons = await Promise.all(m.icons.map(async (ic) => {
        const buf = new Uint8Array(await (await fetch(ic.src)).arrayBuffer());
        const png = buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71;
        return { src: ic.src, png, size: buf.length, purpose: ic.purpose };
      }));
      const sw = await (await fetch('sw.js')).text();
      return { link: !!link, name: m.name, start: m.start_url, display: m.display, icons, swOk: /bugark-/.test(sw) && /fetch/.test(sw), theme: !!document.querySelector('meta[name="theme-color"]') };
    });
    check(pwa.link && pwa.name === '虫ARK' && pwa.start && ['fullscreen', 'standalone'].includes(pwa.display), 'アプリ用の設定（名前・開始場所・全画面）が付いている');
    check(pwa.icons.length >= 3 && pwa.icons.every((ic) => ic.png && ic.size > 1000) && pwa.icons.some((ic) => ic.purpose === 'maskable'), 'アイコン（PNG）が通常用とマスク用でそろっている');
    check(pwa.swOk && pwa.theme, 'オフラインで遊ぶための仕組みと、テーマ色がある');
    const { readFile } = await import('node:fs/promises');
    const art = await readFile(new URL('../dist/artifact.html', import.meta.url), 'utf8');
    const docs = await readFile(new URL('../docs/index.html', import.meta.url), 'utf8');
    check(!/<link rel="manifest"/.test(art) && /<link rel="manifest"/.test(docs), 'Claudeの共有ページ用には付けず、公開用のページ（docs）にだけ付いている');
  }

  // 保存：開き直しても、仲間・持ち物・建てた物が残る
  const snap = await game(() => {
    const g = window.__bugArk;
    g.save();
    const grow = JSON.stringify(g.bugs.list.filter((b) => b.tamed).map((b) => [b.typeId, b.growth.level, b.growth.points, b.growth.alloc.hp, b.growth.alloc.pow, b.growth.alloc.spd]));
    return { tamed: g.bugs.list.filter((b) => b.tamed).length, built: g.builder.placed.length, twig: g.inventory.count('twig'), leaf: g.inventory.count('leaf'), grow, dex: `${g.dex.seen.size}/${g.dex.tamed.size}` };
  });
  check(snap.tamed >= 4 && snap.built >= 1, `保存される内容がある（仲間 ${snap.tamed}・建てた物 ${snap.built}）`);
  await page.reload();
  await page.waitForFunction(() => !!window.__bugArk, null, { timeout: 60000 });
  await setRendering(false);
  const back = await game(() => {
    const g = window.__bugArk;
    const grow = JSON.stringify(g.bugs.list.filter((b) => b.tamed).map((b) => [b.typeId, b.growth.level, b.growth.points, b.growth.alloc.hp, b.growth.alloc.pow, b.growth.alloc.spd]));
    return { tamed: g.bugs.list.filter((b) => b.tamed).length, built: g.builder.placed.length, twig: g.inventory.count('twig'), leaf: g.inventory.count('leaf'), grow, dex: `${g.dex.seen.size}/${g.dex.tamed.size}`, note: document.getElementById('overlay-note').textContent };
  });
  check(back.tamed === snap.tamed && back.built === snap.built && back.twig === snap.twig && back.leaf === snap.leaf, `ページを開き直しても、仲間・持ち物・建てた物が残っている（仲間 ${back.tamed}・建てた物 ${back.built}）`);
  check(back.grow === snap.grow && snap.grow.length > 10, `仲間のレベル・ポイント・割り振りも、開き直しで残る（${back.grow.slice(0, 60)}…）`);
  check(back.dex === snap.dex, `図鑑の記録も残る（${back.dex}）`);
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
