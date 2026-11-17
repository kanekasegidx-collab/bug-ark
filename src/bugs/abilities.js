// 虫ごとの「特有の動き」。仲間にして乗っているときに、決まったキーで使える。
// どの虫がどの動きを持つかは、src/bugs/bugTypes.js の ability で決まる。
// 新しい動きを足すときは、ここに1つ追加する。
//   keyLabel / text … 画面に出す案内
//   control(bug, dt, input, 状況) … 毎フレーム呼ばれる。速さや曲がりやすさを変えたいときは値を返す
import { damp, clamp } from '../util.js';

export const ABILITIES = {
  /** ダンゴムシ：丸まって転がる。歩くより速いが、曲がりにくい。水の中では使えない。 */
  roll: {
    keyLabel: 'Shift',
    text: '丸まって転がる（ぶつかると攻撃）',
    touchText: '丸まる',
    control(bug, dt, input, { wading }) {
      const want = (input.down('ShiftLeft') || input.down('ShiftRight')) && !wading;
      if (want !== bug.rolling) {
        bug.rolling = want;
        if (!want) bug.rollAngle = 0;
      }
      return want ? { speed: bug.def.ability.speed, turn: 3.4 } : null;
    },
  },

  /** カブトムシ：はばたいて飛ぶ。キーを押している間は上がり、離すとゆっくり降りる。Shiftで急いで降りる。 */
  fly: {
    airborne: true, // 空中にいられる（落ちるかどうかは、control が決める）
    keyLabel: 'Space',
    text: '飛ぶ（押している間、上がる。Shiftで急いで降りる）',
    touchText: '飛ぶ',
    control(bug, dt, input) {
      const a = bug.def.ability;
      const up = input.down('Space');
      const dive = !up && (input.down('ShiftLeft') || input.down('ShiftRight'));
      bug.altVel = damp(bug.altVel, up ? a.climb : dive ? -a.dive : -a.sink, up || dive ? 5 : 2.5, dt);
      bug.alt = clamp(bug.alt + bug.altVel * dt, 0, a.maxAlt);
      if ((bug.alt <= 0 && bug.altVel < 0) || (bug.alt >= a.maxAlt && bug.altVel > 0)) bug.altVel = 0;
      if (bug.alt <= 0.15) return null;
      // 十分な高さがあれば、石やキノコなどの小さな障害物の上を通りこせる
      return { speed: a.speed, turn: 3.2, minR: bug.alt > a.clearAlt ? a.clearRadius : 0 };
    },
  },

  /**
   * カマキリ：短い距離だけ飛べる。実物のカマキリは、羽ばたきは弱く、ふんばって少し飛んだら
   * 滑るように降りてくる。スタミナ（stamina 秒）がある間だけ上がれて、切れたら滑空して降りる。
   * 地面にいる間にスタミナがもどる。
   */
  flutter: {
    airborne: true,
    keyLabel: 'Space',
    text: '短く飛ぶ（押している間、少しだけ上がれる。切れたら滑って降りる）',
    touchText: '飛ぶ',
    control(bug, dt, input) {
      const a = bug.def.ability;
      if (bug.stamina == null) bug.stamina = a.stamina;
      const grounded = bug.alt <= 0.05;
      if (grounded) bug.stamina = Math.min(a.stamina, bug.stamina + dt * a.recharge);
      const want = input.down('Space') && bug.stamina > 0;
      if (want) bug.stamina = Math.max(0, bug.stamina - dt);
      const down = !want && (input.down('ShiftLeft') || input.down('ShiftRight'));
      bug.altVel = damp(bug.altVel, want ? a.climb : down ? -a.dive : -a.sink, want || down ? 4 : 2, dt);
      bug.alt = clamp(bug.alt + bug.altVel * dt, 0, a.maxAlt);
      if ((bug.alt <= 0 && bug.altVel < 0) || (bug.alt >= a.maxAlt && bug.altVel > 0)) bug.altVel = 0;
      if (bug.alt <= 0.15) return null;
      return { speed: a.speed, turn: 2.6, minR: bug.alt > a.clearAlt ? a.clearRadius : 0 };
    },
  },

  /** バッタ：大ジャンプ。草むらも石もひとっとびで越える。 */
  leap: {
    airborne: true, // 空中にいられる（落ちるかどうかは、control が決める）
    keyLabel: 'Space',
    text: '大ジャンプ',
    touchText: 'ジャンプ',
    control(bug, dt, input) {
      const a = bug.def.ability;
      if (bug.alt <= 0 && input.wasPressed('Space')) {
        bug.altVel = a.power;
        bug.alt = 0.01;
        bug.events.push('leap');
      }
      if (bug.alt <= 0) return null;
      bug.altVel -= a.gravity * dt;
      bug.alt = Math.max(0, bug.alt + bug.altVel * dt);
      if (bug.alt === 0) bug.altVel = 0;
      return { speed: a.speed, turn: 2.6, minR: bug.alt > a.clearAlt ? a.clearRadius : 0 };
    },
  },

  /** チョウ：ひらひら飛ぶ。キーをはなしても落ちず、その高さにとどまる。 */
  hover: {
    airborne: true, // 空中にいられる（落ちるかどうかは、control が決める）
    keyLabel: 'Space',
    text: 'ひらひら飛ぶ（Spaceで上がる・Shiftで下がる。はなしても落ちない）',
    touchText: '上がる',
    control(bug, dt, input) {
      const a = bug.def.ability;
      const up = input.down('Space');
      const down = !up && (input.down('ShiftLeft') || input.down('ShiftRight'));
      bug.altVel = damp(bug.altVel, up ? a.climb : down ? -a.climb : 0, 4, dt);
      bug.alt = clamp(bug.alt + bug.altVel * dt, 0, a.maxAlt);
      if ((bug.alt <= 0 && bug.altVel < 0) || (bug.alt >= a.maxAlt && bug.altVel > 0)) bug.altVel = 0;
      if (bug.alt <= 0.15) return null;
      return { speed: a.speed, turn: 4, minR: bug.alt > a.clearAlt ? a.clearRadius : 0 };
    },
  },

  /** カタツムリ：殻にこもる。こもっている間は動けないが、敵の攻撃を受けない。 */
  shell: {
    keyLabel: 'Shift',
    text: '殻にこもって身を守る（押している間）',
    touchText: '殻にこもる',
    control(bug, dt, input) {
      bug.shelled = input.down('ShiftLeft') || input.down('ShiftRight');
      return bug.shelled ? { speed: 0, turn: 0 } : null;
    },
  },
};
