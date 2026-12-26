/* tests/server.py から開く。サンプルを往復させ、結果を /out/ に置く(その後 compare.py で照合する)。 */
(async () => {
  const log = document.getElementById('log');
  const results = [];
  const report = (name, problems, note = '') => {
    results.push({ name, ok: !problems.length, problems, note });
    const line = document.createElement('pre');
    line.className = problems.length ? 'ng' : 'ok';
    line.textContent = `${problems.length ? 'NG' : 'OK'}  ${name}  ${note}${problems.map((p) => '\n      ' + p).join('')}`;
    log.append(line);
  };
  const test = async (name, body) => {
    const problems = [];
    const expect = (condition, message) => { if (!condition) problems.push(message); };
    let note;
    try { note = await body(expect); } catch (e) { problems.push(e.stack || String(e)); }
    report(name, problems, note);
  };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const get = async (url) => new Uint8Array(await (await fetch(url)).arrayBuffer());
  const put = async (name, bytes) => {
    const response = await fetch('/out/' + name, { method: 'POST', body: bytes });
    if (!response.ok) throw new Error('書き出し失敗: ' + response.status);
  };
  const errorCode = (body) => { try { body(); return null; } catch (e) { return e.code || String(e); } };

  await Pur.init();

  await test('MD5(RFC 1321の値と境界の長さ)', (expect) => {
    const text = (s) => Pur.md5(new TextEncoder().encode(s));
    expect(text('') === 'd41d8cd98f00b204e9800998ecf8427e', '空');
    expect(text('abc') === '900150983cd24fb0d6963f7d28e17f72', 'abc');
    expect(text('1234567890'.repeat(8)) === '57edf4a22be3c955ac49da2e2107b67a', '80文字');
  });

  const samples = await (await fetch('/samples.json')).json();
  const loaded = {};
  for (const path of samples) {
    await test(path, async (expect) => {
      const input = await get('/samples/' + path);
      const doc = loaded[path] = Pur.read(input);
      const output = Pur.write(doc);
      for (const p of Pur.check(output, doc)) expect(false, p);
      await put(path.replaceAll('/', '__'), output);
      const broken = path.includes('10-from-scratch');
      expect(doc.checksumValid === !broken, 'チェックサムの判定が違う');
      expect(doc.warnings.length === (broken ? 1 : 0), '警告: ' + doc.warnings.join(' / '));
      const count = {};
      for (const item of doc.items) count[item.type] = (count[item.type] || 0) + 1;
      return `画像${doc.images.size} ${JSON.stringify(count)}`;
    });
  }

  await test('有理数の並び順を順位に直す', (expect) => {
    const doc = loaded['investigation/32-rational-probe.pur'];
    const names = [...doc.items].sort((a, b) => a.order - b.order).map((i) => i.name);
    expect(same(names, ['e_neg', 'e_zero', 'e_three', 'e_half', 'e_five', 'e_big']), names.join());
  });

  await test('新規作成(全種類、入れ子、日本語、NULを含む文字列)', async (expect) => {
    const doc = Pur.create();
    const source = [...loaded['investigation/03-two.pur'].images.values()];
    const [a, b] = source.map((s) => Pur.addImage(doc, { ...s, source: 'C:/画像/赤.png' }));
    expect(Pur.addImage(doc, source[0]) === a, '同じ画像が二重に登録された');
    const add = (type, props) => { const item = Pur.newItem(doc, type, props); doc.items.push(item); return item.id; };
    const outer = add('group', { name: '外側 😀', backgroundColor: '#80305070', transform: Pur.translation(20, -15) });
    const inner = add('group', { parent: outer, transform: Pur.translation(-30, 20) });
    add('image', { image: a, parent: inner, name: '回転', transform: [0, 1.5, 0, -0.75, 0, 0, -75, 30, 1], opacity: 0.65, locked: 1, flags: 3 });
    add('image', { image: b, parent: inner, bounds: Pur.rectPath(-16, -8, 10.5, 7.25), transform: Pur.translation(65, 30), comment: '1行目\n2行目' });
    add('image', { image: a, comment: '007', transform: Pur.translation(200, 30) });
    add('note', { text: '<html><body><p>日本語のノート 😀 &lt;b&gt;</p></body></html>', style: 1, textColor: '#ffeaeaea', backgroundColor: '#a0203040', fixedSize: [200, 80] });
    add('note', { text: '前\0後', name: '' });
    add('drawing', { strokes: [
      Pur.newStroke([[0, -90, 90], [1, 90, 90]]),
      Pur.newStroke([[0, -90, 110], [2, -40, 150], [3, 40, 70], [3, 90, 110]], { rgba: [240, 100, 35, 255], width: 3, style: 1 }),
    ] });
    const output = Pur.write(doc);
    for (const p of Pur.check(output, doc)) expect(false, p);
    const again = Pur.read(output);
    expect(again.items.some((i) => i.text === '前\0後'), 'NULを含む文字列が壊れた');
    expect(again.items.some((i) => i.name === '外側 😀'), '絵文字が壊れた');
    // compare.py が値を確かめる。NUL入りのノートはPureRefに渡さないよう除く。
    doc.items = doc.items.filter((i) => i.text !== '前\0後');
    await put('_new.pur', Pur.write(doc));
  });

  await test('照合が違いを見つける', (expect) => {
    const doc = loaded['investigation/21-group.pur'];
    const bytes = Pur.write(doc);
    const change = (index, props) => ({ ...doc, items: doc.items.map((i, n) => (n === index ? { ...i, ...props } : i)) });
    expect(Pur.check(bytes, change(0, { opacity: 0.5 })).length === 1, '不透明度');
    expect(Pur.check(bytes, change(0, { transform: Pur.translation(1, 2) })).length === 1, '位置');
    expect(Pur.check(bytes, { ...doc, items: doc.items.slice(0, 2).map((i) => ({ ...i, parent: -1 })) }).length > 0, '件数');
    const flipped = bytes.slice(); flipped[200] ^= 1;
    expect(Pur.check(flipped, doc).length > 0, '1ビットの破損');
  });

  await test('削除した画像のデータは書かない', (expect) => {
    const doc = loaded['investigation/03-two.pur'];
    const again = Pur.read(Pur.write({ ...doc, items: doc.items.slice(0, 1) }));
    expect(again.images.size === 1 && again.items.length === 1, `画像${again.images.size}`);
  });

  await test('不正な入力を拒否する', async (expect) => {
    const file = await get('/samples/investigation/21-group.pur');
    const qstring = (s) => [0, 0, 0, s.length * 2, ...[...s].flatMap((c) => [0, c.charCodeAt(0)])];
    const pad = (head) => Uint8Array.from([...head, ...new Array(64).fill(0)]);
    expect(errorCode(() => Pur.read(new Uint8Array(0))) === 'corrupt', '空');
    expect(errorCode(() => Pur.read(new TextEncoder().encode('hello world'))) === 'corrupt', '別形式');
    expect(errorCode(() => Pur.read(pad(qstring('1.10')))) === 'legacy-1x', '1.x');
    expect(errorCode(() => Pur.read(pad(qstring('3.0')))) === 'too-new', '3.0');
    const codes = new Set();
    for (let n = 0; n < file.length; n += 997) codes.add(errorCode(() => Pur.read(file.subarray(0, n))));
    expect(same([...codes], ['corrupt']), '途中で切れたファイル: ' + [...codes]);
    let opened = 0;
    codes.clear();
    for (let n = 0; n < file.length; n += 211) {
      const bad = file.slice(); bad[n] ^= 0xff;
      const code = errorCode(() => { Pur.read(bad); opened++; });
      if (code) codes.add(code);
    }
    expect([...codes].every((c) => ['corrupt', 'too-new', 'legacy-1x'].includes(c)), '破損: ' + [...codes]);
    const doc = loaded['investigation/21-group.pur'];
    const loop = doc.items.map((i) => (i.id === 3 ? { ...i, parent: 0 } : i));
    expect(errorCode(() => Pur.write({ ...doc, items: loop })) === 'invalid-doc', '親子の循環');
    return `1バイト破損: 警告つきで開けた${opened}件、拒否コード ${[...codes]}`;
  });

  await test('大きなファイル(画像100MB)', (expect) => {
    const doc = Pur.create();
    for (let i = 0; i < 20; i++) {
      const data = new Uint8Array(5 << 20).fill(i);
      const image = Pur.addImage(doc, { data, width: 1000, height: 1000, format: 'png' });
      doc.items.push(Pur.newItem(doc, 'image', { image }));
    }
    let t = performance.now();
    const lap = () => { const d = performance.now() - t; t = performance.now(); return Math.round(d) + 'ms'; };
    const bytes = Pur.write(doc); const w = lap();
    Pur.read(bytes); const r = lap();
    for (const p of Pur.check(bytes, doc)) expect(false, p);
    return `書き出し${w} 読み込み${r} 照合${lap()}`;
  });

  window.testResults = results;
  report('合計', results.filter((r) => !r.ok).map((r) => r.name), `${results.filter((r) => r.ok).length}/${results.length}`);
  window.testDone = true;
})();
