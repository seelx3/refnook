/* 画面を<iframe>で動かし、操作と保存を確かめる。tests/server.py から開く。
 * #run を付けて開くと自動で全項目を実行する。付けなければ openSample(パス) で表示の確認に使える。 */
const frame = document.getElementById('app');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let win, page, canvas, written = null, disk = null;

async function setup() {
  while (!(frame.contentDocument && frame.contentDocument.readyState === 'complete' && frame.contentWindow.Note)) await wait(50);
  win = frame.contentWindow; page = win.document; canvas = page.getElementById('canvas');
  canvas.setPointerCapture = () => {}; // 合成イベントでは使えない
  if (location.hash === '#run') win.I18n.set('ja'); // 下の検証は日本語の文を見る。最後の項目で既定の英語に戻す
}
let faults = []; // 保存のたびに先頭から1つずつ使う。{ at: 'create'|'close'|'after', error, change }
function fakeHandle(name, bytes) {
  disk = new win.File([bytes], name, { lastModified: 1000 });
  return {
    kind: 'file', name, getFile: async () => disk, requestPermission: async () => 'granted',
    createWritable: async () => {
      const fault = faults.shift() || {}, fail = () => { throw new win.DOMException('テスト用の失敗', fault.error); };
      let data = null;
      if (fault.change) disk = new win.File([new Uint8Array(3)], name, { lastModified: 5555 });
      if (fault.at === 'create') fail();
      return {
        write: async (d) => { data = d; }, abort: async () => {},
        close: async () => {
          if (fault.at === 'close') fail();
          disk = new win.File([fault.at === 'corrupt' ? data.slice(1) : data], name, { lastModified: disk.lastModified + 1 });
          written = data;
          if (fault.at === 'after') fail();
        },
      };
    },
  };
}
const idle = async () => { await wait(30); while (!page.getElementById('busy').hidden) await wait(30); await wait(30); };
async function openBytes(name, bytes) {
  win.showOpenFilePicker = async () => [fakeHandle(name, bytes)];
  page.querySelector('[data-cmd=open]').click();
  await wait(50);
  if (page.getElementById('confirm').open) { page.getElementById('ok').click(); await wait(50); }
  await idle();
}
const sample = async (path) => new Uint8Array(await (await fetch('/samples/' + path)).arrayBuffer());
const openSample = async (path) => openBytes(path.split('/').pop(), await sample(path));

const pointer = (type, x, y, more = {}) => canvas.dispatchEvent(new win.PointerEvent(type,
  { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y, ...more }));
function dragTo(x0, y0, x1, y1, more) {
  pointer('pointerdown', x0, y0, more);
  for (let i = 1; i <= 5; i++) pointer('pointermove', x0 + (x1 - x0) * i / 5, y0 + (y1 - y0) * i / 5, more);
  pointer('pointerup', x1, y1, more);
}
const click = (x, y, more) => { pointer('pointerdown', x, y, more); pointer('pointerup', x, y, more); };
const key = (k, more = {}) => win.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more }));

async function runAll() {
  const log = document.getElementById('log'); log.hidden = false;
  const results = window.testResults = [];
  const test = async (name, body) => {
    const problems = [];
    try { await body((ok, message) => { if (!ok) problems.push(message); }); } catch (e) { problems.push(e.stack || String(e)); }
    results.push({ name, ok: !problems.length, problems });
    log.textContent += `${problems.length ? 'NG' : 'OK'}  ${name}${problems.map((p) => '\n      ' + p).join('')}\n`;
  };
  const save = async () => {
    written = null;
    key('s', { ctrlKey: true });
    await idle();
    if (!written) throw new Error('保存されなかった: ' + page.getElementById('message').textContent);
    return Pur.read(written);
  };
  const near = (a, b, e = 1e-6) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= e);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const dirty = () => page.getElementById('file').textContent.startsWith('●');
  await Pur.init();

  // 画像2枚(赤 64x32、青 30x90)を離して置く。画面の中央に来るので位置を計算できる。
  const source = [...Pur.read(await sample('investigation/03-two.pur')).images.values()];
  const make = () => {
    const doc = Pur.create();
    const [red, blue] = source.map((s) => Pur.addImage(doc, s));
    const add = (type, props) => { const i = Pur.newItem(doc, type, props); doc.items.push(i); return i.id; };
    add('image', { image: red, transform: Pur.translation(-100, 0) });
    add('image', { image: blue, transform: Pur.translation(100, 0) });
    const group = add('group', { transform: Pur.translation(0, 150) });
    add('image', { image: red, parent: group, transform: [2, 0, 0, 0, 2, 0, 10, 0, 1] });
    return doc;
  };
  let doc, scale, at;
  const reset = async (d = make()) => {
    doc = d;
    await openBytes('test.pur', Pur.write(d));
    // 範囲: 左-132、上-45、右115、下192(グループの余白10を含む)
    const top = page.getElementById('bar').offsetHeight, w = win.innerWidth, h = win.innerHeight;
    scale = Math.min((w - 80) / 247, (h - top - 80) / 237, 8);
    at = (x, y) => [w / 2 + (x + 8.5) * scale, top + (h - top) / 2 + (y - 73.5) * scale];
  };
  const T = (d, id) => d.items.find((i) => i.id === id).transform;

  await test('開いただけで保存すると、内容もサムネイルも変わらない', async (expect) => {
    const before = await sample('investigation/20-note.pur');
    await openBytes('a.pur', before);
    await save();
    for (const p of Pur.check(written, Pur.read(before))) expect(false, p);
    const a = Pur.read(before), b = Pur.read(written);
    expect(near([...a.thumbnail], [...b.thumbnail]), 'サムネイル');
    expect(near(a.metadata.sceneRect, b.metadata.sceneRect), 'シーンの範囲');
  });
  await test('移動', async (expect) => {
    await reset();
    dragTo(...at(-100, 0), ...at(-80, 10));
    expect(dirty(), '未保存の印がない');
    const d = await save();
    expect(near(T(d, 0), Pur.translation(-80, 10)), T(d, 0));
    expect(near(T(d, 1), Pur.translation(100, 0)), '他のアイテムが動いた');
    expect(!dirty(), '保存後も未保存の印が残る');
    expect(d.metadata.sceneRect === null, 'シーンの範囲が古いまま');
    expect(d.thumbnail && d.thumbnail[0] === 0xff, 'サムネイルがJPEGでない');
  });
  await test('元に戻す、やり直す', async (expect) => {
    await reset();
    dragTo(...at(-100, 0), ...at(-80, 10));
    key('z', { ctrlKey: true });
    expect(!dirty(), '戻しても未保存のまま');
    key('y', { ctrlKey: true });
    expect(near(T(await save(), 0), Pur.translation(-80, 10)), 'やり直しの結果');
  });
  await test('角のドラッグで、反対の角を固定して拡大', async (expect) => {
    await reset();
    click(...at(-100, 0));
    dragTo(...at(-68, 16), ...at(-4, 48)); // 右下を2倍の位置へ
    expect(near(T(await save(), 0), [2, 0, 0, 0, 2, 0, -68, 16, 1], 1e-3), T(await save(), 0));
  });
  await test('回転(Shiftで15度ずつ)', async (expect) => {
    await reset();
    click(...at(-100, 0));
    const [x, y] = at(-100, -16), [cx, cy] = at(-100, 0), r = cy - y + 26;
    dragTo(x, y - 26, cx + r, cy + 3, { shiftKey: true }); // 上から右へ = 90度
    expect(near(T(await save(), 0), [0, 1, 0, -1, 0, 0, -100, 0, 1], 1e-6), '90度にならない');
  });
  await test('グループは全体で動き、ダブルクリックで中身を動かせる', async (expect) => {
    await reset();
    dragTo(...at(10, 150), ...at(0, 140));
    let d = await save();
    expect(near(T(d, 2), Pur.translation(-10, 140)) && near(T(d, 3), T(doc, 3)), 'グループの移動');
    const [x, y] = at(0, 140);
    click(x, y);
    canvas.dispatchEvent(new win.MouseEvent('dblclick', { clientX: x, clientY: y, bubbles: true }));
    dragTo(x, y, ...at(5, 145));
    d = await save();
    expect(near(T(d, 2), Pur.translation(-10, 140)), 'グループまで動いた');
    expect(near(T(d, 3), [2, 0, 0, 0, 2, 0, 15, 5, 1]), '中身: ' + T(d, 3));
  });
  await test('囲んで選択し、まとめて反転', async (expect) => {
    await reset();
    dragTo(...at(-131, -40), ...at(114, 40)); // グループ(上端108)には触れない
    expect(page.getElementById('count').textContent === '2個を選択', page.getElementById('count').textContent);
    key('h');
    const d = await save(); // 外接矩形は -132..115、中心 -8.5
    expect(near(T(d, 0), [-1, 0, 0, 0, 1, 0, 83, 0, 1]) && near(T(d, 1), [-1, 0, 0, 0, 1, 0, -117, 0, 1]), `${T(d, 0)} / ${T(d, 1)}`);
  });
  await test('重ね順', async (expect) => {
    await reset();
    click(...at(-100, 0)); key(']');
    let d = await save();
    expect(d.items[d.items.length - 1].id === 0, '最前面');
    key('[');
    d = await save();
    expect(d.items[0].id === 0, '最背面');
  });
  await test('グループの複製と削除', async (expect) => {
    await reset();
    click(...at(10, 150)); key('d', { ctrlKey: true });
    let d = await save();
    const copy = d.items.filter((i) => i.id > 3);
    expect(copy.length === 2 && copy.find((i) => i.type === 'image').parent === copy.find((i) => i.type === 'group').id, '複製の親子関係');
    expect(d.images.size === 2, '画像データが増えた');
    key('Delete');
    d = await save();
    expect(d.items.length === 4, `削除後 ${d.items.length}`);
  });
  await test('ロックすると動かせず、消せない', async (expect) => {
    await reset();
    click(...at(-100, 0)); key('l');
    dragTo(...at(-100, 0), ...at(-50, 0)); key('Delete');
    const d = await save();
    expect(d.items.length === 4 && near(T(d, 0), T(doc, 0)) && d.items.find((i) => i.id === 0).locked === 1, 'ロックが効いていない');
  });
  await test('ドラッグ中のEscで取り消し', async (expect) => {
    await reset();
    pointer('pointerdown', ...at(-100, 0)); pointer('pointermove', ...at(0, 0));
    key('Escape'); pointer('pointerup', ...at(0, 0));
    expect(!dirty(), '変更が残った');
  });
  await test('別のアプリが変更していたら、上書き前に確認する', async (expect) => {
    await reset();
    dragTo(...at(-100, 0), ...at(-80, 10));
    disk = new win.File([disk], 'test.pur', { lastModified: 99999 });
    written = null;
    key('s', { ctrlKey: true });
    await wait(100);
    const dialog = page.getElementById('confirm');
    expect(dialog.open, '確認が出ない');
    dialog.querySelector('[value=cancel]').click();
    await idle();
    expect(!written, '「やめる」を選んだのに保存した');
  });
  await test('保存の一時的な失敗は、自動でやり直す', async (expect) => {
    const message = () => page.getElementById('message').textContent;
    const attempt = async (list) => { await reset(); dragTo(...at(-100, 0), ...at(-80, 10)); faults = list; written = null; key('s', { ctrlKey: true }); await idle(); };
    const temporary = (at) => ({ at, error: 'InvalidStateError' });
    for (const at of ['create', 'close']) {
      await attempt([temporary(at), temporary(at)]);
      expect(written && !dirty() && message().includes('保存しました'), `${at}: ${message()}`);
    }
    await attempt([temporary('after'), { at: 'create', error: 'TypeError' }]);
    expect(!dirty() && faults.length === 1, '書けていたのに、やり直した');
    await attempt([{ ...temporary('create'), change: true }]);
    expect(!written && dirty() && disk.size === 3 && message().includes('別のアプリ'), '他のアプリの変更を上書きした: ' + message());
    await attempt([{ at: 'create', error: 'NotAllowedError' }]);
    expect(!written && dirty() && message().includes('NotAllowedError'), '許可がないときの扱い: ' + message());
    await attempt([{ at: 'corrupt' }]);
    expect(dirty() && message().includes('一致しません'), '書き込み内容の違いを見逃した: ' + message());
    faults = [];
  });
  await test('本物のファイルハンドルで保存(ブラウザ内の領域)', async (expect) => {
    const root = await win.navigator.storage.getDirectory();
    const handle = await root.getFileHandle('test.pur', { create: true });
    await reset();
    dragTo(...at(-100, 0), ...at(-80, 10));
    win.showSaveFilePicker = async () => handle;
    for (let i = 0; i < 3; i++) {
      key('s', { ctrlKey: true, shiftKey: i === 0 });
      await idle();
      expect(!dirty(), `${i + 1}回目: ${page.getElementById('message').textContent}`);
      const d = Pur.read(new Uint8Array(await (await handle.getFile()).arrayBuffer()));
      expect(d.checksumValid && near(T(d, 0), Pur.translation(-80 + i, 10)), `${i + 1}回目の内容`);
      click(...at(-80, 10)); key('ArrowRight');
    }
    await root.removeEntry('test.pur');
  });
  const command = (name) => page.querySelector(`[data-cmd=${name}]`).click();
  await test('切り抜き: 範囲だけが変わり、後から全体に戻せる', async (expect) => {
    await reset(); // 赤は64x32、中心(-100,0)
    click(...at(-100, 0)); key('c');
    expect(!page.getElementById('crop').hidden, '切り抜きが始まらない');
    dragTo(...at(-132, -16), ...at(-122, -10)); // 左上の角
    dragTo(...at(-68, 0), ...at(-88, 0));       // 右の辺
    key('Enter');
    let d = await save(), item = d.items.find((i) => i.id === 0);
    expect(same(item.bounds, Pur.rectPath(-22, -10, 34, 26)), JSON.stringify(item.bounds));
    expect(near(item.transform, T(doc, 0)) && d.images.get(item.image).data.length === doc.images.get(item.image).data.length, '画像本体か位置が変わった');
    key('c'); dragTo(...at(-100, 0), ...at(100, 0)); key('Escape'); // 取り消し
    expect(!dirty(), 'Escで変更が残った');
    key('c'); dragTo(...at(-100, 0), ...at(100, 0)); key('Enter');   // 枠ごと右端まで
    item = (await save()).items.find((i) => i.id === 0);
    expect(same(item.bounds, Pur.rectPath(-2, -10, 34, 26)), '枠の移動: ' + JSON.stringify(item.bounds));
    key('c'); page.getElementById('cropAll').click(); page.getElementById('cropDone').click();
    item = (await save()).items.find((i) => i.id === 0);
    expect(same(item.bounds, Pur.rectPath(-32, -16, 64, 32)), '全体に戻らない');
  });
  await test('グループ化と解除で、見た目の位置と重なりが変わらない', async (expect) => {
    const d0 = make();
    d0.items[1].transform = [0, 2, 0, -2, 0, 0, 100, 0, 1]; // 90度回転と拡大
    await reset(d0);
    // 子のワールド行列を求める
    const world = (d, id) => { let i = d.items.find((n) => n.id === id), m = new DOMMatrix(); for (; i; i = d.items.find((n) => n.id === i.parent)) { const t = i.transform; m = new DOMMatrix([t[0], t[1], t[3], t[4], t[6], t[7]]).multiply(m); } return [m.a, m.b, m.c, m.d, m.e, m.f]; };
    key('a', { ctrlKey: true });
    expect(page.getElementById('count').textContent === '3個を選択', '選択');
    key('g', { ctrlKey: true });
    let d = await save();
    const g = d.items.find((i) => i.id === 4);
    expect(g && g.type === 'group' && [0, 1, 2].every((id) => d.items.find((i) => i.id === id).parent === 4), '親子関係');
    for (const id of [0, 1, 2, 3]) expect(near(world(d, id), world(d0, id), 1e-9), `位置 ${id}`);
    key('g', { ctrlKey: true, shiftKey: true });
    d = await save();
    expect(d.items.length === 4 && [0, 1, 2].every((id) => d.items.find((i) => i.id === id).parent === -1), '解除後の親');
    for (const id of [0, 1, 2, 3]) expect(near(world(d, id), world(d0, id), 1e-9), `解除後の位置 ${id}`);
    expect(same(d.items.map((i) => i.id), d0.items.map((i) => i.id)), '重ね順 ' + d.items.map((i) => i.id));
  });
  await test('グループの解除: 不透明度を引き継ぎ、前後のアイテムとの重なりを保つ', async (expect) => {
    const d0 = make();
    d0.items[2].opacity = 0.5; d0.items[3].opacity = 0.8;
    d0.items.push(Pur.newItem(d0, 'image', { image: 0, transform: Pur.translation(0, 60) }));
    await reset(d0);
    let hitGroup = false;
    for (let y = win.innerHeight - 45; y > win.innerHeight / 2 && !hitGroup; y -= 10) { click(win.innerWidth / 2, y); hitGroup = !page.getElementById('tools').hidden && !page.getElementById('ungroup').hidden; }
    expect(hitGroup, 'グループを選べない');
    command('ungroup');
    const d = await save(), child = d.items.find((i) => i.id === 3);
    expect(Math.abs(child.opacity - 0.4) < 1e-9, child.opacity);
    expect(same(d.items.map((i) => i.id), [0, 1, 3, 4]), '重ね順 ' + d.items.map((i) => i.id));
  });
  await test('整列、等間隔、大きさ、自動配置', async (expect) => {
    const start = async (list) => {
      const d = Pur.create(), [red, blue] = source.map((s) => Pur.addImage(d, s));
      for (const [k, x, y] of list) d.items.push(Pur.newItem(d, 'image', { image: k ? blue : red, transform: Pur.translation(x, y) }));
      doc = d;
      await openBytes('a.pur', Pur.write(d)); key('a', { ctrlKey: true });
    };
    const boxes = async () => (await save()).items.map((i) => { const [w, h] = i.image ? [30, 90] : [64, 32], t = i.transform; return [t[6] - w / 2 * t[0], t[7] - h / 2 * t[4], t[6] + w / 2 * t[0], t[7] + h / 2 * t[4]]; });
    const all = (list) => list.every((v) => Math.abs(v - list[0]) < 1e-9);
    const spots = [[0, 0, 0], [1, 200, 40], [0, 500, -60]];
    for (const [name, pick] of [['alignLeft', (b) => b[0]], ['alignCenter', (b) => b[0] + b[2]], ['alignRight', (b) => b[2]], ['alignTop', (b) => b[1]], ['alignMiddle', (b) => b[1] + b[3]], ['alignBottom', (b) => b[3]],
      ['sameHeight', (b) => b[3] - b[1]], ['sameWidth', (b) => b[2] - b[0]]]) {
      await start(spots); command(name);
      const list = (await boxes()).map(pick);
      expect(all(list), `${name}: ${list}`);
    }
    await start(spots); command('spreadX');
    let b = await boxes();
    expect(Math.abs((b[1][0] - b[0][2]) - (b[2][0] - b[1][2])) < 1e-9 && b[0][0] === -32 && b[2][2] === 532, `等間隔 ${JSON.stringify(b)}`);
    await start([[0, 0, 0], [1, 5, 5], [0, 10, 10], [1, 15, 0], [0, 3, 3]]); command('pack');
    b = await boxes();
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) expect(b[i][2] <= b[j][0] || b[j][2] <= b[i][0] || b[i][3] <= b[j][1] || b[j][3] <= b[i][1], `重なり ${i},${j}`);
    key('z', { ctrlKey: true });
    b = await boxes();
    expect(b[1][0] === -10, '1回で元に戻らない');
  });
  await test('グレースケールと不透明度', async (expect) => {
    await reset();
    click(...at(-100, 0)); key('g');
    const slider = page.getElementById('opacity');
    for (const v of [80, 60, 40]) { slider.value = v; slider.dispatchEvent(new win.Event('input')); }
    slider.dispatchEvent(new win.Event('change'));
    let i = (await save()).items.find((n) => n.id === 0);
    expect(i.flags === 3 && i.opacity === 0.4, `${i.flags} ${i.opacity}`);
    key('z', { ctrlKey: true }); key('g');
    i = (await save()).items.find((n) => n.id === 0);
    expect(i.flags === 1 && i.opacity === 1, `戻した後 ${i.flags} ${i.opacity}`);
  });
  await test('壊れたファイルを開いても、今の内容は残る', async (expect) => {
    await reset();
    await openBytes('bad.pur', new Uint8Array(500));
    expect(page.getElementById('message').textContent.includes('失敗'), 'エラーが出ない');
    expect(page.getElementById('file').textContent === 'test.pur', page.getElementById('file').textContent);
  });
  // ---- 画像の追加
  const picture = async (w, h, paint, type = 'image/png') => {
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, w, h); if (paint) paint(g);
    return new Uint8Array(await (await c.convertToBlob({ type, quality: 0.95 })).arrayBuffer());
  };
  const transfer = (files, text) => {
    const t = new win.DataTransfer();
    for (const [name, data] of files) t.items.add(new win.File([data], name));
    if (text) t.setData('text/plain', text);
    return t;
  };
  const drop = async (files, x, y) => {
    canvas.dispatchEvent(new win.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer(files), clientX: x, clientY: y }));
    await wait(100); await idle();
  };
  const paste = async (files, text) => {
    page.body.dispatchEvent(new win.ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer(files, text) }));
    await wait(100); await idle();
  };
  const editor = page.getElementById('editor');
  const noteOf = (d) => d.items.find((i) => i.type === 'note');
  const lines = (note) => win.Note.parse(note.text, '#eaeaea').list.map((p) => p.runs.map((r) => r.text).join(''));

  await test('画像をドロップした位置に、元のデータのまま追加する', async (expect) => {
    await reset();
    const png = await picture(40, 20);
    await drop([['参考 1.png', png]], ...at(0, 60));
    let d = await save();
    const item = d.items.find((i) => i.id === 4);
    expect(item && near(T(d, 4), Pur.translation(0, 60), 1 / scale), item && T(d, 4));
    expect(item.name === '参考 1' && item.z === 5, '名前か重ね順');
    const image = d.images.get(item.image);
    expect(same([...image.data], [...png]) && image.width === 40 && image.format === 'png', '画像データ');
    key('z', { ctrlKey: true });
    d = await save();
    expect(d.items.length === 4 && d.images.size === 2, '元に戻しても残っている');
  });
  await test('複数の画像は重ならずに並び、同じ画像のデータは1つだけ持つ', async (expect) => {
    await reset();
    const a = await picture(40, 20), b = await picture(30, 50);
    await drop([['a.png', a], ['b.png', b], ['c.png', a], ['メモ.txt', new Uint8Array([1, 2, 3])]], 300, 300);
    expect(page.getElementById('message').textContent.includes('メモ.txt'), '読めないファイルの知らせがない');
    const d = await save(), added = d.items.filter((i) => i.id > 3);
    expect(added.length === 3 && d.images.size === 4, `${added.length}個、画像${d.images.size}`);
    const boxes = added.map((i) => { const m = d.images.get(i.image), t = i.transform; return [t[6] - m.width / 2, t[7] - m.height / 2, t[6] + m.width / 2, t[7] + m.height / 2]; });
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      const [p, q] = [boxes[i], boxes[j]];
      expect(p[2] <= q[0] || q[2] <= p[0] || p[3] <= q[1] || q[3] <= p[1], `重なり ${p} / ${q}`);
    }
  });
  await test('JPEGの向き情報は、画素を変えずに回転へ置き換える', async (expect) => {
    await reset();
    const jpeg = await picture(60, 20, null, 'image/jpeg');
    const exif = [0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    const rotated = Uint8Array.from([0xff, 0xd8, ...exif, ...jpeg.subarray(2)]);
    const shown = await createImageBitmap(new Blob([rotated]));
    expect(shown.width === 20, `前提: 向き6なら縦長に見える(${shown.width})`);
    await drop([['a.jpg', rotated]], 300, 300);
    const d = await save(), item = d.items.find((i) => i.id === 4), image = d.images.get(item.image);
    expect(near(T(d, 4).slice(0, 5), [0, 1, 0, -1, 0]), T(d, 4));
    expect(image.width === 60 && image.height === 20 && image.format === 'jpg', `${image.width}x${image.height}`);
    expect(image.data.length === rotated.length && image.data.filter((v, i) => v !== rotated[i]).length === 1, '向き以外が変わった');
  });
  await test('貼り付けた画像と文章', async (expect) => {
    await reset();
    await paste([['image.png', await picture(10, 10)]]);
    expect((await save()).items.length === 5, '画像');
    await paste([], '1行目 <b>&amp;\r\n\r\n  3行目');
    const d = await save(), note = noteOf(d);
    expect(note && same(lines(note), ['1行目 <b>&amp;', '', '  3行目']), note && JSON.stringify(lines(note)));
    key('z', { ctrlKey: true });
    expect(!noteOf(await save()), '1回で元に戻らない');
  });
  // ---- ノート
  const typeIn = (text) => { page.execCommand('insertText', false, text); };
  const selectAll = () => page.execCommand('selectAll');
  await test('ノートを追加し、書式を付けて保存', async (expect) => {
    await reset();
    pointer('pointermove', ...at(0, 60));
    key('n');
    expect(!editor.hidden, '編集欄が出ない');
    typeIn('見出し'); page.execCommand('insertParagraph'); typeIn('本文 😀  二つ空白');
    selectAll(); page.querySelector('[data-format=bold]').click();
    page.getElementById('size').value = 30; page.getElementById('size').dispatchEvent(new win.Event('change'));
    page.getElementById('color').value = '#ff8800'; page.getElementById('color').dispatchEvent(new win.Event('change'));
    page.getElementById('background').value = '#102030'; page.getElementById('background').dispatchEvent(new win.Event('input'));
    page.querySelector('[data-format=justifyCenter]').click();
    key('Escape');
    expect(editor.hidden, '編集が終わらない');
    const note = noteOf(await save());
    expect(same(lines(note), ['見出し', '本文 😀  二つ空白']), JSON.stringify(lines(note)));
    const p = win.Note.parse(note.text, '#eaeaea').list[0], s = p.runs[0].style;
    expect(String(s.weight) === '700' && s.size === 30 && win.Note.hex(s.color) === '#ff8800' && s.align === 'center', note.text);
    expect(note.backgroundColor === '#ff102030', note.backgroundColor);
    const box = win.Note.layout(note);
    expect(Math.abs(note.transform[6] - box.width * note.transform[0] / 2) < 1 / scale && Math.abs(note.transform[7] - 60 - box.height * note.transform[0] / 2) < 1 / scale, '左上が動いた');
  });
  await test('編集を始めて終えるだけなら、ノートは変わらない', async (expect) => {
    for (const path of ['investigation/20-note-only.pur', 'examples/standalone-demo.pur']) {
      await openSample(path);
      const before = Pur.read(await sample(path));
      const count = before.items.filter((i) => i.type === 'note').length;
      key('a', { ctrlKey: true });
      expect(count > 0, 'ノートがない');
      // 解析→編集欄→HTML→解析で、文字と書式が保たれるか
      for (const note of before.items.filter((i) => i.type === 'note')) {
        const parsed = win.Note.parse(note.text, '#eaeaea'), probe = page.createElement('div');
        win.Note.fill(probe, parsed);
        const again = win.Note.layout({ ...note, text: win.Note.collect(probe, parsed.base) }), old = win.Note.layout(note);
        expect(again.width === old.width && again.height === old.height && again.lines.length === old.lines.length, `${path}: 寸法が変わる`);
      }
    }
    await openSample('investigation/20-note-only.pur');
    const r = win.innerWidth, note = noteOf(Pur.read(await sample('investigation/20-note-only.pur')));
    let found = false;
    for (let x = 20; x < r && !found; x += 20) for (let y = 80; y < win.innerHeight && !found; y += 20) {
      click(x, y);
      if (!page.getElementById('edit').hidden && !page.getElementById('tools').hidden) found = true;
    }
    expect(found, 'ノートを選べない');
    key('Enter');
    expect(!editor.hidden, 'Enterで編集できない');
    key('Escape');
    expect(!dirty(), '変更扱いになった');
    key('Enter'); typeIn('追記'); key('Escape');
    const after = noteOf(await save());
    expect(same(lines(after), [lines(note)[0] + '追記']), JSON.stringify(lines(after)));
    expect(Math.abs((after.transform[6] - win.Note.layout(after).width / 2) - (note.transform[6] - win.Note.layout(note).width / 2)) < 1e-6, '左端が動いた');
  });
  await test('書式の往復(箇条書き、リンク、部分的な色、空行)', async (expect) => {
    const html = '<html><head><meta name="qrichtext" content="1" /></head><body style=" font-family:\'Open Sans\'; font-size:22px;">'
      + '<p align="right">a<span style=" color:#ff0000;">赤</span><b>太 <u>下</u></b></p><p style="-qt-paragraph-type:empty;"><br /></p>'
      + '<ul style="-qt-list-indent: 1;"><li>一</li><li>二</li></ul><ol style="-qt-list-indent: 2;"><li>三</li></ol><p><a href="https://example.com/?a=1&amp;b=2">リンク</a></p></body></html>';
    const model = (h) => { const { list } = win.Note.parse(h, '#eaeaea'); return JSON.stringify(list.map((p) => [p.indent, p.marker, p.style.align, p.runs.map(({ text, style: s }) => [text, win.Note.hex(s.color), s.weight === 'bold' ? '700' : String(s.weight), s.underline, s.size, s.href])])); };
    const probe = page.createElement('div'), parsed = win.Note.parse(html, '#eaeaea');
    win.Note.fill(probe, parsed);
    const out = win.Note.collect(probe, parsed.base);
    expect(parsed.list.length === 6, `段落${parsed.list.length}`);
    expect(model(html) === model(out), `${model(html)}\n${model(out)}`);
  });
  await test('ノートに埋め込まれたスクリプトは動かない', async (expect) => {
    const d = make();
    win.hacked = 0;
    d.items.push(Pur.newItem(d, 'note', { transform: Pur.translation(0, 60), text: '<p onclick="hacked=1">x<img src="x" onerror="hacked=1"><script>hacked=1</scr' + 'ipt><a href="javascript:hacked=1">y</a>&lt;img src=x onerror=hacked=1&gt;</p>' }));
    await openBytes('x.pur', Pur.write(d));
    const parsed = win.Note.parse(d.items[4].text, '#eaeaea');
    win.Note.fill(editor, parsed);
    await wait(200);
    expect(!editor.querySelector('img,script,[onclick],[onerror]'), editor.innerHTML);
    expect(win.hacked === 0, '実行された');
    editor.replaceChildren();
  });
  await test('幅を決めると折り返し、高さは文字に合う', async (expect) => {
    await reset();
    key('n'); typeIn('あ'.repeat(40));
    page.getElementById('width').value = 200; page.getElementById('width').dispatchEvent(new win.Event('change'));
    page.getElementById('done').click();
    const note = noteOf(await save()), box = win.Note.layout(note);
    expect(note.fixedSize[0] === 200 && note.fixedSize[1] === box.needed && box.lines.length > 3, `${note.fixedSize} ${box.lines.length}行`);
  });
  await test('編集欄の大きさが、描画したノートと一致する', async (expect) => {
    const d = make();
    d.items = [Pur.newItem({ ...d, items: [] }, 'note', { style: 1, text: '<html><body style="font-size:22px"><p><span style="font-size:14px">Small text</span></p><p><span style="font-size:40px">Big</span> and</p></body></html>' })];
    await openBytes('n.pur', Pur.write(d));
    key('a', { ctrlKey: true }); key('Enter');
    const box = win.Note.layout(d.items[0]);
    expect(Math.abs(editor.offsetHeight - box.height) <= 2 && Math.abs(editor.offsetWidth - box.width) <= 2, `${editor.offsetWidth}x${editor.offsetHeight} / ${box.width}x${box.height}`);
    key('Escape');
    expect(!dirty(), '変更扱いになった');
  });
  await test('空のノートは残らない。文字を全部消すとノートも消える', async (expect) => {
    await reset();
    key('n'); key('Escape');
    expect(!dirty(), '空のノートで変更扱いになった');
    key('n'); typeIn('x'); key('Escape');
    expect((await save()).items.length === 5, '追加');
    key('Enter'); selectAll(); page.execCommand('delete'); key('Escape');
    expect((await save()).items.length === 4, '削除');
  });
  await test('新規の直後は未保存の印がなく、ノートや画像を追加すると付く', async (expect) => {
    const marked = (on, when) => expect(dirty() === on && page.title.startsWith('●') === on, `${when}: ${page.getElementById('file').textContent} / ${page.title}`);
    await reset();
    page.querySelector('[data-cmd=create]').click();
    await wait(300); await idle();
    expect(page.getElementById('file').textContent.endsWith('無題.pur'), '新規になっていない');
    marked(false, '新規の直後');
    key('n'); typeIn('x'); key('Escape');
    marked(true, 'ノートの追加後');
    key('z', { ctrlKey: true });
    marked(false, '元に戻した後');
    await drop([['a.png', await picture(40, 20)]], 400, 300);
    marked(true, '画像の追加後');
    key('z', { ctrlKey: true });
  });
  await test('新規のボードに画像とノートを置いて保存(比較用に書き出す)', async (expect) => {
    page.querySelector('[data-cmd=create]').click();
    await wait(300); await idle();
    await drop([['横長.png', await picture(300, 120, (g) => { g.fillStyle = '#36c'; g.fillRect(150, 0, 150, 120); })]], 400, 300);
    pointer('pointermove', win.innerWidth / 2, win.innerHeight - 120);
    key('n'); typeIn('ブラウザで書いたノート'); page.execCommand('insertParagraph'); typeIn('2行目');
    selectAll(); page.querySelector('[data-format=bold]').click(); key('Escape');
    win.showSaveFilePicker = async () => fakeHandle('new.pur', new Uint8Array(0));
    const d = await save();
    expect(d.items.length === 2 && d.images.size === 1, `${d.items.length}`);
    await fetch('/out/_edited.pur', { method: 'POST', body: written });
  });

  await test('保存: 拡張子が付かなかったら知らせる', async (expect) => {
    await reset();
    win.showSaveFilePicker = async () => fakeHandle('board', new Uint8Array(0));
    key('s', { ctrlKey: true, shiftKey: true });
    await idle();
    expect(written && page.getElementById('message').textContent.includes('「.pur」が付いていない'), page.getElementById('message').textContent);
  });

  await test('オフライン: 使うファイルがすべて sw.js の一覧にある', async (expect) => {
    const text = async (path) => (await fetch('../' + path)).text();
    const files = [...(await text('sw.js')).match(/const FILES = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const manifest = JSON.parse(await text('manifest.webmanifest'));
    const parsed = new DOMParser().parseFromString(await text('index.html'), 'text/html');
    const used = [...parsed.querySelectorAll('[src], [href]')].map((e) => e.getAttribute('src') || e.getAttribute('href'));
    for (const path of ['index.html', ...used, ...manifest.icons.map((i) => i.src)]) expect(files.includes(path), `一覧にない: ${path}`);
    for (const path of files) expect((await fetch('../' + path)).ok, `ファイルがない: ${path}`);
  });

  const menu = page.getElementById('menu'), right = { button: 2 };
  const shown = () => [...menu.querySelectorAll('button')].filter((b) => b.offsetParent !== null).map((b) => b.dataset.cmd || b.id);
  const choose = (cmd) => menu.querySelector(`[data-cmd=${cmd}]`).click();
  const press = (k) => page.activeElement.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  await test('右クリック: 指したものを選んでメニューを出し、操作できる', async (expect) => {
    await reset();
    click(...at(-100, 0), right);
    expect(same(shown(), ['crop', 'gray', 'flipX', 'flipY', 'front', 'back', 'paste', 'duplicate', 'lock', 'remove']), `画像: ${shown()}`);
    expect(page.getElementById('count').textContent === '1個を選択', '選択されていない');
    choose('gray');
    expect(menu.hidden, '実行しても閉じない');
    expect((await save()).items[0].flags & 2, 'グレーにならない');
    click(...at(-100, 0), right);
    expect(menu.querySelector('[data-cmd=gray]').getAttribute('aria-checked') === 'true', 'チェックが付かない');
    choose('lock');
    click(...at(-100, 0), right);
    expect(page.getElementById('menuLock').textContent === 'ロック解除' && menu.querySelector('[data-cmd=remove]').disabled, 'ロック中の表示');
    choose('lock');
    click(...at(100, 0), right);
    choose('remove');
    const d = await save();
    expect(!d.items.some((i) => i.id === 1) && d.items.length === 3, '指したものだけが消えていない');
  });
  await test('右クリック: 複数の選択を保ち、整列の項目が開く', async (expect) => {
    await reset();
    click(...at(-100, 0)); click(...at(100, 0), { shiftKey: true });
    click(...at(100, 0), right);
    expect(page.getElementById('count').textContent === '2個を選択', '選択が変わった');
    expect(shown().includes('group') && shown().includes('menuAlign') && !shown().includes('alignTop'), `${shown()}`);
    page.getElementById('menuAlign').dispatchEvent(new win.PointerEvent('pointerover', { bubbles: true }));
    expect(shown().includes('alignTop') && menu.querySelector('[data-cmd=spreadX]').disabled, '整列が開かない');
    choose('alignTop');
    const d = await save();
    expect(near([T(d, 0)[7] - 16], [T(d, 1)[7] - 45]), `${T(d, 0)[7]} ${T(d, 1)[7]}`);
  });
  await test('右クリック: 何もない所ではボードのメニュー。ノートはその位置に入る', async (expect) => {
    await reset();
    click(...at(-100, 0));
    click(...at(0, 60), right);
    expect(page.getElementById('tools').hidden, '選択が残った');
    expect(same(shown(), ['paste', 'addImages', 'addNote', 'undo', 'redo', 'selectAll', 'fit', 'create', 'open', 'save', 'saveAs']), `${shown()}`);
    pointer('pointermove', 5, 200);
    choose('addNote'); typeIn('x'); key('Escape');
    const note = noteOf(await save()), box = win.Note.layout(note), s = note.transform[0];
    expect(Math.hypot(note.transform[6], note.transform[7] - 60) <= Math.hypot(box.width, box.height) * s, `${note.transform}`);
  });
  await test('右ドラッグは表示の移動のまま。メニューは外を押すと閉じ、画面からはみ出さない', async (expect) => {
    await reset();
    dragTo(...at(0, 60), ...at(30, 60), right);
    expect(menu.hidden, '右ドラッグでメニューが出た');
    click(win.innerWidth - 2, win.innerHeight - 2, right);
    const r = menu.getBoundingClientRect();
    expect(!menu.hidden && r.right <= win.innerWidth && r.bottom <= win.innerHeight && r.top >= 0, `${r.right} ${r.bottom}`);
    click(20, 200);
    expect(menu.hidden, '外を押しても閉じない');
    expect(!dirty(), '変更扱いになった');
  });
  await test('右クリックから貼り付け: 画像と文章が、その位置に入る。読めなければ知らせる', async (expect) => {
    const message = () => page.getElementById('message').textContent;
    const clipboard = (read) => Object.defineProperty(win.navigator, 'clipboard', { configurable: true, value: read && { read } });
    const item = (type, data) => ({ types: ['text/html', type], getType: async (name) => new win.Blob([name === type ? data : '<b>'], { type: name }) });
    const paste = async (x, y) => { click(...at(x, y), right); pointer('pointermove', 5, 200); choose('paste'); await wait(50); await idle(); };
    try {
      await reset();
      const image = await picture(40, 20);
      clipboard(async () => [item('image/png', image)]);
      await paste(0, 60);
      let d = await save();
      expect(d.items.length === 5 && near(T(d, d.items[4].id).slice(6, 8), [0, 60], 1e-3), `画像: ${d.items.length} ${d.items[4] && d.items[4].transform}`);
      await reset();
      clipboard(async () => [item('text/plain', '貼った文章')]);
      await paste(100, 0); // 画像の上でも使える
      d = await save();
      expect(same(lines(noteOf(d)), ['貼った文章']) && editor.hidden, 'ノートにならない');
      await reset();
      clipboard(async () => []); await paste(0, 60);
      expect(message().includes('貼り付けられる画像や文章がありません'), message());
      clipboard(async () => { throw new win.DOMException('x', 'NotAllowedError'); }); await paste(0, 60);
      expect(message().includes('クリップボードを読めませんでした'), message());
      clipboard(undefined); await paste(0, 60);
      expect(message().includes('このブラウザでは'), message());
      expect(!dirty(), '変更扱いになった');
    } finally { delete win.navigator.clipboard; }
  });
  await test('右クリックから貼り付け(Safari): 貼り付けの命令を使い、JPEGも入る', async (expect) => {
    const message = () => page.getElementById('message').textContent;
    const paste = async (x, y) => { click(...at(x, y), right); pointer('pointermove', 5, 200); choose('paste'); await wait(50); await idle(); };
    let data = null; // null なら吹き出しを閉じた(許可しない)
    // Safariのまね。beforepasteを止めたときだけ、編集欄の外で使える
    page.queryCommandSupported = () => true;
    page.queryCommandEnabled = () => !page.body.dispatchEvent(new win.Event('beforepaste', { bubbles: true, cancelable: true }));
    page.execCommand = (name, ...rest) => name !== 'paste' ? win.Document.prototype.execCommand.call(page, name, ...rest) : Boolean(data) && (page.body.dispatchEvent(new win.ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })), true);
    Object.defineProperty(win.navigator, 'clipboard', { configurable: true, value: { read: async () => { throw new Error('clipboard.read()を使った'); } } });
    try {
      await reset();
      data = transfer([['image.jpg', await picture(40, 20, null, 'image/jpeg')]]);
      await paste(0, 60);
      let d = await save();
      const added = d.items[4];
      expect(d.items.length === 5 && near(T(d, added.id).slice(6, 8), [0, 60], 1e-3) && d.images.get(added.image).format === 'jpg', `画像: ${d.items.length} ${added && added.transform}`);
      await reset();
      data = transfer([], '貼った文章');
      await paste(0, 60);
      expect(same(lines(noteOf(await save())), ['貼った文章']), 'ノートにならない');
      await reset();
      data = transfer([]); await paste(0, 60);
      expect(message().includes('貼り付けられる画像や文章がありません'), message());
      data = null; await paste(0, 60);
      expect(message().includes('クリップボードを読めませんでした'), message());
      expect(!dirty(), '変更扱いになった');
    } finally { for (const name of ['queryCommandSupported', 'queryCommandEnabled', 'execCommand']) delete page[name]; delete win.navigator.clipboard; }
  });
  await test('長押し: 指とペンでメニューが出る。動かす、2本指、短いタップでは出ない', async (expect) => {
    const [x, y] = at(-100, 0);
    for (const pointerType of ['touch', 'pen']) {
      const by = { pointerType };
      await reset();
      pointer('pointerdown', x, y, by); pointer('pointermove', x + 4, y + 3, by); // 指のぶれ
      await wait(600);
      expect(shown().includes('crop') && page.getElementById('count').textContent === '1個を選択', `${pointerType}: ${shown()}`);
      pointer('pointerup', x + 4, y + 3, by);
      expect(!menu.hidden && !dirty(), `${pointerType}: 離すと閉じるか、動いた`);
      choose('gray');
      expect((await save()).items[0].flags & 2, `${pointerType}: 操作できない`);

      pointer('pointerdown', ...at(0, 60), by); await wait(600); pointer('pointerup', ...at(0, 60), by);
      expect(shown().includes('selectAll') && !shown().includes('crop'), `${pointerType} ボード: ${shown()}`);
      click(...at(0, 60), by);
      expect(menu.hidden, `${pointerType}: 外を押しても閉じない`);
      await wait(600);
      expect(menu.hidden, `${pointerType}: タップで出た`);

      pointer('pointerdown', x, y, by); pointer('pointermove', x + 30, y, by); await wait(600);
      expect(menu.hidden, `${pointerType}: 移動中に出た`);
      pointer('pointerup', x + 30, y, by);
      expect(dirty(), `${pointerType}: 移動できない`);
    }
    await reset();
    const one = { pointerType: 'touch' }, two = { pointerType: 'touch', pointerId: 2 };
    pointer('pointerdown', x, y, one); pointer('pointerdown', x + 80, y, two); await wait(600);
    expect(menu.hidden, '2本指で出た');
    pointer('pointerup', x, y, one); pointer('pointerup', x + 80, y, two);
    pointer('pointerdown', x, y, one); pointer('pointercancel', x, y, one); await wait(600);
    expect(menu.hidden && !dirty(), '取り消しの後に出た');
  });
  await test('タッチ: ダブルタップでノートを編集。画面の文字は選択されない', async (expect) => {
    await reset();
    key('n'); typeIn('x'); key('Escape');
    const note = noteOf(await save()), [x, y] = at(note.transform[6], note.transform[7]), by = { pointerType: 'touch' };
    click(x, y, by);
    expect(editor.hidden, '1回で編集になった');
    await wait(500);
    click(x, y, by);
    expect(editor.hidden, '間の空いた2回で編集になった');
    click(x, y, by);
    expect(!editor.hidden, 'ダブルタップで編集にならない');
    const select = (e) => win.getComputedStyle(e).userSelect;
    expect(select(editor) === 'text' && select(page.getElementById('size')) === 'text', '編集欄で選択できない');
    key('Escape');
    for (const e of [page.querySelector('#bar button'), page.getElementById('file'), page.querySelector('#empty h1'), canvas]) expect(select(e) === 'none', `選択できる: ${e.outerHTML}`);
    const touch = new win.Event('touchstart', { bubbles: true, cancelable: true });
    canvas.dispatchEvent(touch);
    expect(touch.defaultPrevented, 'touchstartを止めていない');
  });
  await test('メニューのキーボード操作', async (expect) => {
    await reset();
    click(...at(-100, 0)); click(...at(100, 0), { shiftKey: true });
    key('F10', { shiftKey: true });
    expect(!menu.hidden && page.activeElement.dataset.cmd === 'gray', `${page.activeElement.outerHTML}`);
    press('ArrowUp');
    expect(page.activeElement.dataset.cmd === 'remove', '上で末尾へ');
    while (page.activeElement.id !== 'menuAlign') press('ArrowUp');
    press('ArrowRight');
    expect(page.activeElement.dataset.cmd === 'alignLeft', '右で開かない');
    press('Escape');
    expect(page.activeElement.id === 'menuAlign' && !menu.hidden, 'Escで1段戻らない');
    press('Escape');
    expect(menu.hidden && page.activeElement === canvas && !page.getElementById('tools').hidden, 'Escで閉じて選択が残る');
    key('ContextMenu'); press('h');
    expect(menu.hidden && dirty(), 'ショートカットが効かない');
  });

  await test('表示言語: 訳の漏れがなく、切り替えても編集中の内容が残る', async (expect) => {
    const { JA } = win.I18n, source = async (path) => (await fetch(path)).text();
    const holes = (text) => (text.match(/\{\d\}/g) || []).sort().join();
    for (const [en, ja] of Object.entries(JA)) expect(holes(en) === holes(ja), `値の数が違う: ${en}`);
    const html = await source('../index.html');
    const used = new Set();
    for (const path of ['../js/app.js', '../js/pur.js']) {
      for (const m of (await source(path)).matchAll(/\bt\('([^']*)'/g)) { used.add(m[1]); expect(m[1] in JA, `訳がない: ${m[1]}`); }
    }
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const KEYS = /^(RefNook|EN|English|日本語|100%|\?|[A-Z\][]|Enter|Esc|Del|(Ctrl|Shift)\+.*|[A-Z\][] \/ [A-Z\][])$/; // 訳さない名前とキー
    const see = (text) => { text = text.trim(); if (text && !KEYS.test(text)) { used.add(text); expect(text in JA, `訳がない: ${text}`); } };
    const walker = parsed.createTreeWalker(parsed.documentElement, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('dt') || !/^(Ctrl|N$)/.test(walker.currentNode.data)) see(walker.currentNode.data);
    for (const name of ['title', 'aria-label', 'placeholder']) for (const e of parsed.querySelectorAll(`[${name}]`)) see(e.getAttribute(name));
    see(parsed.querySelector('meta[name=description]').content);
    for (const en of Object.keys(JA)) expect(used.has(en), `使われていない訳: ${en}`);

    await reset();
    key('n'); typeIn('Open'); // 画面の文と同じ文字でも、ノートは訳さない
    const choose = (name) => page.querySelector(`[data-language=${name}]`), open = page.querySelector('[data-cmd=open]');
    expect(open.textContent === '開く' && page.documentElement.lang === 'ja', '日本語になっていない');
    choose('en').click();
    expect(open.textContent === 'Open' && page.documentElement.lang === 'en' && choose('en').getAttribute('aria-pressed') === 'true' && choose('ja').getAttribute('aria-pressed') === 'false', '英語にならない');
    expect(!/[\u3040-\u9fff]/.test(page.body.innerText.replace('日本語', '')), '日本語が残っている');
    expect(!editor.hidden && editor.textContent === 'Open', '編集中のノートが変わった');
    choose('ja').click();
    expect(editor.textContent === 'Open' && open.textContent === '開く', 'ノートの文字まで訳した');
    choose('en').click(); key('Escape');
    expect(page.getElementById('count').textContent === '1 selected', page.getElementById('count').textContent);
    await save();
    expect(page.getElementById('message').textContent.startsWith('Saved to “test.pur”.'), page.getElementById('message').textContent);
    await openBytes('bad.pur', new Uint8Array([1, 2, 3]));
    expect(page.getElementById('message').textContent.includes('Could not load the file.\nThis is not a PureRef file'), page.getElementById('message').textContent);
    // 読めない画像の枠(canvasに描く文)
    const d = make(); d.images.get(d.items[0].image).data = new Uint8Array([9]);
    await openBytes('broken.pur', Pur.write(d)); await wait(200);
    page.querySelector('[data-cmd=fit]').click(); await wait(100);
  });

  log.textContent += `合計 ${results.filter((r) => r.ok).length}/${results.length}\n`;
  window.testDone = true;
}

setup().then(() => { window.ready = true; if (location.hash === '#run') runAll(); });
