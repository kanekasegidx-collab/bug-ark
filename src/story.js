// 物語：ここは博士が机の上につくった「箱庭」。なぜ小さくなったのか、どうすればもどれるのかを、手がかりを集めて調べる。
// 物語は、大きな木の幹に彫られた文字を読むと、はじまる。それまでは、ほかの手がかりは調べられない。
// 手がかりは、公園の箱と南の箱のあちこちに置いてある。近づいて「調べる」と、手帳に書きこまれる。
// 最後の「キノコ畑」だけは、条件がある。記録は save.js でいっしょに保存する。
import * as THREE from 'three';
import { tint, mergeTinted, lowPolyMaterial } from './util.js';
import { WORLD, BIOME, DOORS, heightAt, trunkSurface, makeLeafShapeGeometry } from './world.js';

// 木に彫られた文字の場所（幹の12角形の、ある面のまんなか。スタート地点のほうを向く面）
const CARVE_ANGLE = Math.PI / 4;
const CARVE_Y = 4.4; // 地面からの高さ
const carveAt = (r) => ({ x: WORLD.tree.x + Math.sin(CARVE_ANGLE) * (WORLD.tree.r + r), z: WORLD.tree.z + Math.cos(CARVE_ANGLE) * (WORLD.tree.r + r) });
const SLAB = { x: DOORS.park.x - 4, z: DOORS.park.z + 11 }; // 土管のそばの石板

/** 手がかりの一覧（この順番で、手帳に「つぎの手がかり」を出す） */
export const CLUES = [
  {
    id: 'carving',
    title: '大木に彫られた文字',
    at: carveAt(5.5),
    range: 7,
    text: '大きな木の肌に、深く彫りつけた文字がある。\n「ここは公園ではない。机の上の箱の中——わたしがつくった『箱庭』だ。\n日がめぐるのが早いのも、そのためだ。\nこれを読んでいるなら、きみも箱庭に入ってしまったのだろう。　　——博士」',
    hint: '箱庭……？　博士のほかの手がかりを探そう。スタート地点の近くに、白い紙が落ちている。',
  },
  {
    id: 'notebook',
    title: '博士のメモ',
    at: { x: -5, z: 10 },
    range: 3.4,
    text: '博士の字で、こう書いてある。\n「実験メモ。小さな世界でなら、虫たちの一生を早回しで観察できる。一日を、およそ六分にちぢめた。箱庭は、ふたつ。公園の箱と、南の箱。土管でつないである」\nすみに、走り書きがある。「助手くんが箱をのぞきこんだ拍子に、青いキノコの胞子を吸ってしまった。大変だ！」',
    hint: '青いキノコ……。水たまりのふちに、大きなくつの跡がある。まずそこを調べよう。',
  },
  {
    id: 'footprint',
    title: '大きなくつの跡',
    at: { x: WORLD.puddle.x + 1, z: WORLD.puddle.z + 15 },
    range: 4.5,
    text: '水たまりのふちのどろに、見上げるほど大きなくつの跡。博士が箱を置いたとき、ここを踏んだのだ。\nそのそばに、小さなくつ跡もある。自分のくつと、同じもようだ。ここで転んで、持ち物をばらまいたらしい。',
    hint: '青白く光るキノコが、大きな木の根元の近くに生えているはずだ。',
  },
  {
    id: 'mushroom',
    title: '青く光るキノコ',
    at: { x: -16.5, z: -15 },
    range: 3.6,
    text: '青白く光る、小さなキノコの輪。博士のメモにあった「ちぢみ茸」だろう。\n近づくと、胞子がふわりと舞い上がった。……体が、ほんの少し、ちぢんだ気がする。\nでも、この箱には、このキノコしか生えていない。もとにもどる方法は、別の箱にあるのかもしれない。',
    hint: '転んだときに、ルーペを落とした。空き缶のあたりで、何かが光っている。',
  },
  {
    id: 'loupe',
    title: '自分のルーペ',
    at: { x: WORLD.can.x - 14, z: WORLD.can.z + 7 },
    range: 5,
    text: '自分のルーペが落ちていた。今では、池のように大きい。\nレンズのふちに、赤茶色の土がこびりついている。この公園の土の色ではない。博士のメモにあった「南の箱」の土だろうか。',
    hint: '東のはずれに、土管がある。そのそばに、何かが立っている。',
  },
  {
    id: 'wall',
    title: '石の板に彫られた文字',
    at: { x: SLAB.x - 4.5, z: SLAB.z },
    range: 5,
    text: '土管のそばに立つ石の板に、文字が彫ってある。\n「南へ行く者は、この管をくぐれ。南の箱には、外へ出るための手がかりがある。\nただし、あの土地のアリたちは、キノコを何より大切にしている。気をつけて。　　——博士」',
    hint: '光る目印のついた土管に入ると、南の箱へ行ける。仲間もいっしょに来てくれる。',
  },
  {
    id: 'sign',
    title: '植木鉢の札',
    at: null, // 南の箱ができてから決まる（world.biome.sign）
    range: 4.5,
    text: '札には、こう書いてある。「南国の植物。原産地の土ごと植えてあります」\nその土に、青いキノコの胞子が混じっていたのだ。博士は、ちぢみ茸をここで見つけたのだろう。\nそして、この土といっしょに来たアリは、巣の中でキノコを育てるという。',
    hint: 'ハキリアリの巣のわきに、白いキノコの畑がある。キノコにくわしいアリなら、何か知っているかもしれない。',
  },
  {
    id: 'garden',
    title: 'ハキリアリのキノコ畑',
    at: null, // world.biome.garden
    range: 4.2,
    needs: ['sign'],
    needsAlly: 'leafcutter',
    blocked: 'ハキリアリたちが取りかこんで、畑に近づけない。ハキリアリが仲間にいれば、通してくれそうだ（キノコをあげると仲良くなれる）',
    early: '白いキノコの畑。何か大事なものがありそうだが、まだ何を探せばよいのか分からない（ほかの手がかりを先に集めよう）',
    text: '仲間のハキリアリが、畑の奥から、金色に光るキノコをくわえてきた。\nちぢみ茸と、ついになるキノコ——食べると体が「のびる」キノコだ。\n博士が南の箱に通っていたのは、これを探すためだったのかもしれない。',
    hint: '',
  },
];

const ENDING =
  '金色のキノコを手に取った。これを食べれば、元の大きさにもどれる。\n\n' +
  'ふり返ると、仲間の虫たちが、こちらを見上げている。\n' +
  '箱庭は、博士がつくった小さな世界。でも、虫たちは本物で、いっしょに過ごした時間も本物だった。\n\n' +
  'キノコは、ポケットにしまった。帰ろうと思えば、いつでも帰れる。\n' +
  'それなら、もう少しだけ——この箱庭を、冒険していこう。';

/** 彫り文字の板（透明な地に、彫りこんだように見える文字）。コードで描いた絵を貼る */
function carvedPlane(lines, w, h, ink = '#2b190c', lit = 'rgba(255,240,210,0.55)') {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = Math.round((512 * h) / w);
  const g = cv.getContext('2d');
  const size = Math.floor((cv.height / (lines.length + 1.6)) * 0.8);
  g.font = `700 ${size}px "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP","Noto Serif CJK JP",serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((t, i) => {
    const y = ((i + 1) * cv.height) / (lines.length + 1);
    g.fillStyle = lit; // 文字のふちの影（彫りのくぼみ）
    g.fillText(t, cv.width / 2 + 2, y + 2, cv.width - 20);
    g.fillStyle = ink;
    g.fillText(t, cv.width / 2, y, cv.width - 20);
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
}

export class Story {
  constructor(scene, world) {
    this.world = world;
    this.found = new Set();
    this.done = false; // 結末まで見たか
    this.events = []; // { kind: 'start' | 'found' | 'ending', clue }
    this.markers = new Map();
    const b = world.biome;
    for (const c of CLUES) {
      if (c.id === 'sign' && b.sign) c.at = { x: b.sign.x - 1.2, z: b.sign.z + 2.2 };
      if (c.id === 'garden' && b.garden) c.at = { x: b.garden.x, z: b.garden.z };
    }
    this.buildProps(scene);
    // 見つけていない手がかりの上に浮かぶ、光る目印（遠くからでも分かる）
    const gemGeo = new THREE.OctahedronGeometry(0.42, 0);
    for (const c of CLUES) {
      if (!c.at) continue;
      const mat = new THREE.MeshBasicMaterial({ color: 0xffe27a, transparent: true, opacity: 0.9 });
      const m = new THREE.Mesh(gemGeo, mat);
      m.position.set(c.at.x, heightAt(c.at.x, c.at.z) + this.gemHeight(c), c.at.z);
      scene.add(m);
      this.markers.set(c.id, m);
    }
  }

  /** 物語がはじまったか（大木の彫り文字を読んだか） */
  get started() {
    return this.found.has('carving');
  }

  gemHeight(c) {
    return c.id === 'sign' ? 9 : c.id === 'loupe' ? 3.2 : c.id === 'carving' ? 11 : c.id === 'wall' ? 9.5 : 2.6;
  }

  /** 手がかりの見た目（紙・くつ跡・光るキノコ・ルーペ・金色のキノコ）を置く */
  buildProps(scene) {
    const mat = lowPolyMaterial({ side: THREE.DoubleSide });
    const parts = [];
    const at = (id) => CLUES.find((c) => c.id === id).at;
    const put = (geo, p, y = 0, ry = 0) => {
      geo.rotateY(ry);
      geo.translate(p.x, heightAt(p.x, p.z) + y, p.z);
      parts.push(geo);
    };
    // 手帳の切れはし（罫線つきの紙）
    const page = new THREE.BoxGeometry(3.4, 0.05, 4.4);
    put(tint(page, 0xf3eeda, 0xfffbea), at('notebook'), 0.08, 0.5);
    for (let i = -3; i <= 3; i++) {
      const line = new THREE.BoxGeometry(2.6, 0.02, 0.07);
      line.translate(0, 0, i * 0.5);
      put(tint(line, 0x6f86a8), at('notebook'), 0.13, 0.5);
    }
    // くつの跡（どろのくぼみ）
    const fp = at('footprint');
    for (const [dz, w, l] of [[0, 3.2, 6.5], [-5.2, 2.6, 3.2]]) {
      const g = new THREE.CylinderGeometry(1, 1, 0.08, 14);
      g.scale(w, 1, l / 2);
      g.translate(0, 0, dz);
      put(tint(g, 0x4a3d2c, 0x5a4a36), fp, 0.03, -0.6);
    }
    for (let i = 0; i < 5; i++) {
      const tread = new THREE.BoxGeometry(4.6, 0.04, 0.4);
      tread.translate(0, 0, -2.4 + i * 1.2);
      put(tint(tread, 0x3a2f22), fp, 0.09, -0.6);
    }
    // ルーペ（金属の輪と持ち手）。レンズは別に、すきとおった板で作る
    const lp = at('loupe');
    const ring = new THREE.TorusGeometry(4.2, 0.34, 6, 22);
    ring.rotateX(Math.PI / 2);
    put(tint(ring, 0x8a8f98, 0xc9ced6), lp, 0.4, 0);
    const handle = new THREE.CylinderGeometry(0.55, 0.7, 7, 8);
    handle.rotateZ(Math.PI / 2);
    handle.translate(8, 0, 0);
    put(tint(handle, 0x4a2f20, 0x7a5236), lp, 0.6, 0.7);
    const soil = new THREE.IcosahedronGeometry(0.7, 0);
    soil.scale(1.4, 0.4, 1);
    soil.translate(3.6, 0.5, 1.2);
    put(tint(soil, 0xa0603c), lp, 0, 0);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(4.1, 22).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0xcfe9f5, transparent: true, opacity: 0.35, depthWrite: false }));
    lens.position.set(lp.x, heightAt(lp.x, lp.z) + 0.42, lp.z);
    scene.add(lens);
    // 落ち葉が1枚、ルーペにかかっている
    const leaf = makeLeafShapeGeometry();
    leaf.scale(2.2, 1.4, 2.2);
    put(tint(leaf, 0xb5652e), { x: lp.x - 2.5, z: lp.z - 2 }, 0.75, 1.1);

    // 大木の幹に彫られた文字（幹の面にはりつける）
    const t = WORLD.tree;
    // 幹は12角形の柱なので、彫り文字の板は、その面（となり合う2つの角を結ぶ平らな面）にぴったり合わせて置く
    const gy = heightAt(t.x, t.z) + CARVE_Y;
    const a0 = CARVE_ANGLE - Math.PI / 12 + 1e-5;
    const a1 = CARVE_ANGLE + Math.PI / 12 - 1e-5;
    const r0 = trunkSurface(a0, gy);
    const r1 = trunkSurface(a1, gy);
    const p0 = { x: Math.sin(a0) * r0, z: Math.cos(a0) * r0 };
    const p1 = { x: Math.sin(a1) * r1, z: Math.cos(a1) * r1 };
    const mx = (p0.x + p1.x) / 2;
    const mz = (p0.z + p1.z) / 2;
    let nx = p1.z - p0.z;
    let nz = p0.x - p1.x;
    if (nx * mx + nz * mz < 0) { nx = -nx; nz = -nz; }
    const nl = Math.hypot(nx, nz);
    nx /= nl;
    nz /= nl;
    const carve = carvedPlane(['ここは公園ではない。', '机の上の箱の中', '——わたしの「箱庭」だ。', '', '　　　　　　　　博士'], 5.6, 4.2, '#f0dcae', 'rgba(35,18,6,0.85)'); // 彫って白木が見えた色
    carve.position.set(t.x + mx + nx * 0.12, gy, t.z + mz + nz * 0.12);
    carve.rotation.y = Math.atan2(nx, nz);
    scene.add(carve);
    // 土管のそばの石板（文字が彫ってある）
    const slabGeo = new THREE.BoxGeometry(1.2, 8, 5.4);
    slabGeo.translate(0, 4, 0);
    const slab = new THREE.Mesh(tint(slabGeo, 0x7c7e78, 0xb0b1a8), mat);
    slab.position.set(SLAB.x, heightAt(SLAB.x, SLAB.z) - 0.3, SLAB.z);
    slab.castShadow = true;
    slab.receiveShadow = true;
    scene.add(slab);
    const slabText = carvedPlane(['南へ行く者は、', 'この管をくぐれ。', '', '　　　　　　博士'], 4.6, 5.4, '#26261f', 'rgba(240,240,230,0.5)');
    slabText.position.set(SLAB.x - 0.65, heightAt(SLAB.x, SLAB.z) + 4.2, SLAB.z);
    slabText.rotation.y = -Math.PI / 2;
    scene.add(slabText);
    this.world.colliders.push({ x: SLAB.x, z: SLAB.z, r: 2.4 });

    const fixed = new THREE.Mesh(mergeTinted(parts), mat);
    fixed.receiveShadow = true;
    fixed.castShadow = true;
    scene.add(fixed);

    // 光るキノコ（青＝ちぢむ、金＝のびる）。光は、時間でゆっくり明るくなったり暗くなったりする
    this.glowMats = [];
    const glowCluster = (p, color, n, spread) => {
      const m = new THREE.MeshBasicMaterial({ color });
      const group = new THREE.Group();
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const r = spread * (0.75 + ((i * 37) % 10) / 30);
        const h = 0.5 + ((i * 53) % 10) / 14;
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, h, 5), m);
        stem.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.3, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2), m);
        cap.position.set(Math.cos(a) * r, h, Math.sin(a) * r);
        group.add(stem, cap);
      }
      const halo = new THREE.Mesh(new THREE.IcosahedronGeometry(spread + 1.1, 1), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, depthWrite: false }));
      halo.scale.y = 0.45;
      halo.position.y = 0.6;
      group.add(halo);
      group.position.set(p.x, heightAt(p.x, p.z), p.z);
      scene.add(group);
      this.glowMats.push({ mat: m, halo: halo.material, base: new THREE.Color(color) });
      return group;
    };
    glowCluster(at('mushroom'), 0x8fd8ff, 9, 1.5);
    const g = at('garden');
    if (g) {
      this.golden = glowCluster({ x: g.x + 0.4, z: g.z - 0.3 }, 0xffd95a, 1, 0.01);
      this.golden.scale.setScalar(1.5);
    }
  }

  has(id) {
    return this.found.has(id);
  }

  /** つぎに探す手がかり（まだ見つけていない、いちばん前のもの） */
  get next() {
    return CLUES.find((c) => !this.found.has(c.id)) || null;
  }

  /** 手帳に出す「つぎの手がかり」の文 */
  get nextHint() {
    if (this.done) return '手がかりは、すべて集めた。金色のキノコは、ポケットの中にある。';
    const last = [...CLUES].reverse().find((c) => this.found.has(c.id));
    if (!last) return '大きな木の幹に、何かが彫られている。光る目印のところへ行って、「調べる」。';
    if (last.hint) return last.hint;
    const n = this.next;
    return n ? `まだ調べていない場所がある（光る目印を探そう）。` : '';
  }

  /**
   * 近くにある手がかりと、いま出せる操作を返す。
   * 戻り値：{ clue, canTake, hint }（近くになければ null）
   */
  near(player, bugs) {
    if (player.isMounted && player.mount.alt > 2) return null;
    for (const c of CLUES) {
      if (!c.at || this.found.has(c.id)) continue;
      if (!this.started && c.id !== 'carving') continue; // 物語は、彫り文字を読むまではじまらない
      if (Math.hypot(c.at.x - player.pos.x, c.at.z - player.pos.z) > c.range) continue;
      if (c.needs && !c.needs.every((id) => this.found.has(id))) return { clue: c, canTake: false, hint: c.early };
      if (c.needsAlly && !bugs.some((b) => b.tamed && b.typeId === c.needsAlly)) return { clue: c, canTake: false, hint: c.blocked };
      return { clue: c, canTake: true };
    }
    return null;
  }

  /** 手がかりを調べる */
  take(clue) {
    if (this.found.has(clue.id)) return false;
    this.found.add(clue.id);
    if (clue.id === 'carving') this.events.push({ kind: 'start', clue });
    this.events.push({ kind: 'found', clue });
    if (clue.id === 'garden') {
      this.done = true;
      this.events.push({ kind: 'ending', clue });
    }
    return true;
  }

  update(dt, time) {
    for (const [id, m] of this.markers) {
      const c = CLUES.find((x) => x.id === id);
      m.visible = !this.found.has(id) && (this.started || id === 'carving');
      if (!m.visible) continue;
      m.position.y = heightAt(c.at.x, c.at.z) + this.gemHeight(c) + Math.sin(time * 2 + c.at.x) * 0.25;
      m.rotation.y = time * 1.4;
    }
    const pulse = 0.55 + 0.45 * Math.sin(time * 1.8);
    for (const gm of this.glowMats) {
      gm.mat.color.copy(gm.base).multiplyScalar(0.55 + 0.45 * pulse);
      gm.halo.opacity = 0.05 + 0.12 * pulse;
    }
    if (this.golden) this.golden.visible = this.found.has('sign') && !this.found.has('garden');
  }

  /** 手帳の中身（HTML） */
  html(newId = null) {
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>');
    const rows = CLUES.filter((c) => this.found.has(c.id)).map((c) => `<li class="st${c.id === newId ? ' new' : ''}"><b>${esc(c.title)}</b><p>${esc(c.text)}</p></li>`);
    const count = `<li class="st-sum">手がかり ${this.found.size} / ${CLUES.length}</li>`;
    const hint = this.nextHint ? `<li class="st-hint"><b>つぎの手がかり</b><p>${esc(this.nextHint)}</p></li>` : '';
    const end = this.done ? `<li class="st st-end"><b>結末</b><p>${esc(ENDING)}</p></li>` : '';
    const empty = rows.length ? '' : '<li class="st"><p>なぜ小さくなったのか、まだ何も分からない。大きな木の幹に、光る目印がある。</p></li>';
    return count + hint + end + [...rows].reverse().join('') + empty;
  }

  toSave() {
    return { found: [...this.found], done: this.done };
  }

  load(data) {
    if (!data || typeof data !== 'object') return;
    const ids = new Set(CLUES.map((c) => c.id));
    for (const id of Array.isArray(data.found) ? data.found : []) if (ids.has(id)) this.found.add(id);
    // 前の版の記録：手がかりを見つけていれば、物語ははじまっているものとする
    if (this.found.size > 0) this.found.add('carving');
    if (this.found.has('sign') || this.found.has('garden')) this.found.add('wall');
    this.done = !!data.done && this.found.has('garden');
  }
}

export { ENDING, BIOME };
