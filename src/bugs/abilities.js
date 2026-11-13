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
    keyLabel: 'Space',
    text: '飛ぶ（押している間、上がる。Shiftで急いで降りる）',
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
};
