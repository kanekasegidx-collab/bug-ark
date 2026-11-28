// 通信プレイの画面（はじまる画面・一時停止の画面の中にある、合言葉のやりとり）
export function bindCoopUi(coop, hud) {
  const $ = (id) => document.getElementById(id);
  const box = $('coop-box');
  if (!box) return;
  const el = {
    status: $('coop-status'),
    idle: $('coop-idle'),
    hostFlow: $('coop-hostflow'),
    guestFlow: $('coop-guestflow'),
    hcode: $('coop-hcode'),
    hanswer: $('coop-hanswer'),
    gcode: $('coop-gcode'),
    ganswer: $('coop-ganswer'),
    leave: $('coop-leave'),
  };
  const useStun = !new URLSearchParams(location.search).has('nostun'); // ?nostun は動作確認用（同じ通信環境の中だけ）
  const show = () => {
    const live = coop.connected;
    el.idle.hidden = coop.role !== null || live;
    el.hostFlow.hidden = !(coop.role === 'host' && !live);
    el.guestFlow.hidden = !(coop.role === 'guest' && !live);
    el.leave.hidden = coop.role === null;
  };
  coop.onStatus = (text) => {
    el.status.textContent = text;
    show();
  };
  const fail = (e) => {
    el.status.textContent = `うまくいきませんでした：${e && e.message ? e.message : e}`;
    show();
  };
  const copy = async (area, label) => {
    area.select();
    try {
      await navigator.clipboard.writeText(area.value);
      hud.toast(`${label}をコピーしました`);
    } catch {
      document.execCommand('copy');
      hud.toast(`${label}をコピーしました（できていなければ、手でコピーしてください）`);
    }
  };
  $('coop-host').addEventListener('click', async () => {
    el.status.textContent = '合言葉を作っています…（数秒かかります）';
    try {
      el.hcode.value = await coop.startHost(useStun);
      show();
    } catch (e) {
      coop.role = null;
      fail(e);
    }
  });
  $('coop-join').addEventListener('click', () => {
    coop.leave(true);
    coop.role = 'guest';
    el.status.textContent = 'ホストの合言葉を貼ってください';
    show();
  });
  $('coop-hcopy').addEventListener('click', () => copy(el.hcode, '合言葉'));
  $('coop-gcopy').addEventListener('click', () => copy(el.ganswer, '返事'));
  $('coop-hconnect').addEventListener('click', async () => {
    try {
      await coop.finishHost(el.hanswer.value);
    } catch (e) {
      fail(e);
    }
  });
  $('coop-gmake').addEventListener('click', async () => {
    el.status.textContent = '返事を作っています…（数秒かかります）';
    try {
      el.ganswer.value = await coop.startGuest(el.gcode.value, useStun);
      show();
    } catch (e) {
      coop.role = 'guest';
      fail(e);
    }
  });
  el.leave.addEventListener('click', () => {
    coop.leave();
    el.hcode.value = el.hanswer.value = el.gcode.value = el.ganswer.value = '';
    show();
  });
  show();
}
