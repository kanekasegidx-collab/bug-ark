// 野生の虫の「その虫らしい動き」。ふだんは歩くだけでなく、種類ごとの特技をひろう。
// どの虫がどの動きをするかは、src/bugs/bugTypes.js の wild で決まる。
//   stopAndGo … true なら、止まってはジャンプをくりかえして進む（バッタ）
//   every     … [最短, 最長]秒ごとに、歩きの途中でひと飛びする（カブトムシの短い飛行など）
//   walk / flee … ひと飛びの形。T＝空中にいる秒数、H＝いちばん高い高さ、S＝前へ進む速さ、gap＝着地してから次までの秒数
//   rollAway  … おどろいて丸まったあと、ころがって逃げる（ダンゴムシ）
//   erratic   … ふらふらと、ゆれながら飛ぶ（チョウ・ホタル）
import { angleDamp } from '../util.js';

const rand = (bug, [a, b]) => a + bug.rng() * (b - a);

/** ひと飛びをはじめる。向きは、いまの体の向き（d があれば、そこまでの距離にあわせて飛ぶ長さを縮める） */
function launch(bug, a, d = Infinity, mode = 'walk') {
  const reach = a.S * a.T;
  const S = d < reach ? Math.max(a.S * 0.3, d / a.T) : a.S;
  bug.arc = { t: 0, T: a.T, H: a.H, S, dx: Math.sin(bug.yaw), dz: Math.cos(bug.yaw), gap: a.gap, mode };
}

/**
 * 歩く・逃げるときの移動を、この虫らしい動きに置きかえる。
 * 置きかえたときは true を返す（そのときは、ふつうの歩きはしない）。
 */
export function wildMove(bug, tx, tz, dt) {
  const w = bug.def.wild;
  if (!w || bug.tamed || (!w.stopAndGo && !w.every)) return false;
  const mode = bug.state === 'flee' ? 'flee' : bug.state === 'walk' ? 'walk' : null;
  const a = mode && (w[mode] || w.walk);
  if (!a) return false;
  if (bug.arc) return true; // 空中にいる間は、wildTick が動かす
  if (bug.lure) return false; // 罠にさそわれている間は、ふつうに歩いて向かう（歩きと罠で向きを引っぱり合わないように）
  if (bug.isEating || bug.pendingTame || bug.trapTimer > 0) return false;
  bug.arcCool -= dt;
  if (w.stopAndGo) {
    // 止まって、次に向かう方へ体を向け、向いたらジャンプする
    const dx = tx - bug.pos.x;
    const dz = tz - bug.pos.z;
    bug.yaw = angleDamp(bug.yaw, Math.atan2(dx, dz), 14, dt);
    let off = Math.atan2(dx, dz) - bug.yaw;
    off = Math.abs(((off + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI);
    if (bug.arcCool <= 0 && off < 0.35) launch(bug, a, mode === 'walk' ? Math.hypot(dx, dz) : Infinity, mode);
    return true;
  }
  if (bug.arcCool <= 0 && !bug.world.inPuddle(bug.pos.x, bug.pos.z, 1)) {
    // 歩いている行き先へ向かって、そこまでの距離をこえない範囲で飛ぶ（すみかから遠くはなれてしまわないように）
    const dx = tx - bug.pos.x;
    const dz = tz - bug.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 4) {
      bug.yaw = Math.atan2(dx, dz);
      launch(bug, a, d, mode);
      return true;
    }
    bug.arcCool = 1; // 近すぎるときは、歩いて行く
  }
  return false;
}

/**
 * 毎コマ呼ばれる。ひと飛びの最中なら、高さと前進を動かして true を返す。
 * 次のときは、ひと飛びをやめる：仲間になった・乗られた・気絶した・罠にかかった・食べている・襲うなど別の状態になった。
 */
export function wildTick(bug, dt, time) {
  const w = bug.def.wild;
  if (!w || bug.tamed) return false;
  const r = bug.arc;
  if (r) {
    const cancel = bug.mounted || bug.cling || bug.isAsleep || bug.isEating || bug.pendingTame || bug.trapTimer > 0 || bug.state === 'chase' || bug.state === 'curl'; // 襲われた・おどろいて丸まったときは、そこでやめる
    if (cancel) {
      bug.arc = null;
      return false;
    }
    r.t += dt;
    const u = Math.min(1, r.t / r.T);
    bug.alt = 4 * r.H * u * (1 - u);
    bug.altVel = (4 * r.H * (1 - 2 * u)) / r.T;
    bug.pos.x += r.dx * r.S * dt;
    bug.pos.z += r.dz * r.S * dt;
    bug.world.resolve(bug.pos, bug.def.radius * 0.85);
    bug.moving = true;
    bug.speedNow = r.S;
    if (u >= 1) {
      bug.arc = null;
      bug.alt = 0;
      bug.altVel = 0;
      bug.arcCool = rand(bug, r.gap || w.every || [0.4, 1.4]);
    }
    return true;
  }
  // ふらふら飛ぶ虫：進行方向に対して、左右にゆれる
  if (w.erratic && bug.moving && !bug.isAsleep) {
    const k = Math.sin(time * 3.3 + bug.home.x * 1.7) * bug.speedNow * 0.55 * dt;
    bug.pos.x += Math.cos(bug.yaw) * k;
    bug.pos.z -= Math.sin(bug.yaw) * k;
  }
  return false;
}

/** おどろいて丸まっている間の、ころがって逃げる動き（ダンゴムシ）。ころがっているときは true */
export function wildRollAway(bug, dt, fromX, fromZ) {
  const ra = bug.def.wild && bug.def.wild.rollAway;
  if (!ra) return false;
  bug.curlT += dt;
  const on = bug.curlT > ra.delay && bug.curlT < ra.delay + ra.seconds;
  bug.rolling = on;
  if (!on) return false;
  const ax = bug.pos.x - fromX;
  const az = bug.pos.z - fromZ;
  const ad = Math.hypot(ax, az) || 1;
  bug.moveToward(bug.pos.x + (ax / ad) * 10, bug.pos.z + (az / ad) * 10, ra.speed, dt);
  bug.rollAngle += (ra.speed * dt) / bug.def.ability.ballRadius;
  return true;
}
