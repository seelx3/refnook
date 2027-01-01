/*
 * 編集画面。
 * アイテムは不変オブジェクトとして扱う。変更するときは新しい items 配列を作って commit() する。
 * そのため、元に戻す処理は以前の配列に差し替えるだけで済む。
 */
(function () {
  'use strict';

  const { t } = I18n;
  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');

  // ---------------------------------------------------------------- 行列 [a,b,c,d,e,f](canvasと同じ並び)

  const mul = (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const invert = (m) => {
    const det = m[0] * m[3] - m[1] * m[2];
    if (!Number.isFinite(1 / det)) return null;
    return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
      (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
  };
  const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const fromQt = (t) => [t[0], t[1], t[3], t[4], t[6], t[7]];
  const toQt = (m) => [m[0], m[1], 0, m[2], m[3], 0, m[4], m[5], 1];
  const IDENTITY = [1, 0, 0, 1, 0, 0];
  /** 点(x,y)を中心に m を行う */
  const about = (x, y, m) => mul(mul([1, 0, 0, 1, x, y], m), [1, 0, 0, 1, -x, -y]);

  // 矩形は [左, 上, 右, 下]
  const corners = ([l, t, r, b]) => [[l, t], [r, t], [r, b], [l, b]];
  const boxOf = (points) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of points) {
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    }
    return box[0] <= box[2] ? box : null;
  };
  const mapBox = (m, box) => boxOf(corners(box).map(([x, y]) => apply(m, x, y)));
  const grow = ([l, t, r, b], n) => [l - n, t - n, r + n, b + n];
  const overlaps = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
  const union = (boxes) => boxOf(boxes.filter(Boolean).flatMap((b) => [[b[0], b[1]], [b[2], b[3]]]));

  // ---------------------------------------------------------------- 状態

  let doc = null;
  let items = [];
  let savedItems = items;      // 保存済みの内容。items と同じ配列なら未変更
  let scene = buildScene(items);
  let selection = new Set();
  let entered = new Set();     // ダブルクリックで中に入ったグループ
  let undoStack = [], redoStack = [];
  let view = { x: 0, y: 0, scale: 1 };
  let drag = null;
  let fileName = '', fileHandle = null, fileModified = 0;
  let busy = false;
  let editing = null;          // 編集中のノート
  let cropping = null;         // 切り抜き中の画像 { node, matrix(画素→ワールド), rect(画素), touched }

  /** 描画と当たり判定に使う派生データ。items が変わるたびに作り直す。 */
  function buildScene(list) {
    const nodes = new Map(list.map((item) => [item.id, { item, children: [], parent: null, world: IDENTITY, box: null, worldBox: null }]));
    const roots = [];
    for (const node of nodes.values()) {
      node.parent = nodes.get(node.item.parent) || null;
      (node.parent ? node.parent.children : roots).push(node);
    }
    const byZ = (a, b) => a.item.z - b.item.z || a.item.id - b.item.id;
    const visit = (node, parentWorld) => {
      node.local = fromQt(node.item.transform);
      node.world = mul(parentWorld, node.local);
      node.children.sort(byZ);
      for (const child of node.children) visit(child, node.world);
      node.box = itemBox(node);
      node.worldBox = node.box && mapBox(node.world, node.box);
      node.treeBox = union([node.worldBox, ...node.children.map((c) => c.treeBox)]);
    };
    roots.sort(byZ);
    for (const node of roots) visit(node, IDENTITY);
    return { nodes, roots, box: union(roots.map((n) => n.treeBox)) };
  }

  function itemBox({ item, children }) {
    if (item.type === 'image') return boxOf(item.bounds.elements.map((e) => [e[1], e[2]]));
    if (item.type === 'note') {
      const { width, height } = Note.layout(item);
      return [-width / 2, -height / 2, width / 2, height / 2];
    }
    if (item.type === 'drawing') {
      return union(item.strokes.map((s) => {
        const box = boxOf(s.path.elements.map((e) => [e[1], e[2]]));
        return box && grow(box, s.width / 2);
      }));
    }
    // PureRefはグループの背景の範囲に線を含めない。線しかないときは、選べるように線で決める。
    const solid = children.filter((c) => c.item.type !== 'drawing');
    const inner = union((solid.length ? solid : children).map((c) => c.box && mapBox(c.local, c.box)));
    return inner && grow(inner, 10);
  }

  function setItems(next) {
    items = next;
    scene = buildScene(items);
    selection = new Set([...selection].filter((id) => scene.nodes.has(id)));
    entered = new Set([...entered].filter((id) => scene.nodes.has(id)));
    refresh();
  }

  function commit(next) {
    undoStack.push(items);
    if (undoStack.length > 200) undoStack.shift();
    redoStack = [];
    setItems(next);
  }

  function step(from, to) {
    if (!from.length || drag) return;
    to.push(items);
    setItems(from.pop());
  }

  const isDirty = () => items !== savedItems || Boolean(editing && editing.touched) || Boolean(cropping && cropping.touched);

  // ---------------------------------------------------------------- 画像
  //
  // 縮小版を常に持ち、拡大して足りなくなったときだけ原寸を使う。原寸は合計画素数で上限を設ける。

  const PREVIEW = 768;
  const FULL_PIXELS = 120e6;
  let pictures = new Map(); // 画像id -> { state, preview, full, gray, used }
  let queue = [], decoding = 0, fullPixels = 0, frame = 0;

  function pictureOf(id) {
    let p = pictures.get(id);
    if (!p) {
      const image = doc.images.get(id);
      p = { image, state: image && image.data ? 'waiting' : 'missing', preview: null, full: null, gray: null, used: 0, ready: null };
      pictures.set(id, p);
    }
    return p;
  }

  function schedule(task) {
    return new Promise((resolve) => { queue.push(async () => resolve(await task())); pump(); });
  }
  function pump() {
    while (decoding < 4 && queue.length) {
      decoding++;
      queue.shift()().finally(() => { decoding--; pump(); draw(); });
    }
  }

  async function decode(image) {
    const blob = new Blob([image.data]);
    const bitmap = await createImageBitmap(blob);
    // 縦横が入れ替わっていたら、PureRefは向きの情報を使わずに記録している。
    if (bitmap.width !== image.width && bitmap.width === image.height && bitmap.height === image.width) {
      bitmap.close();
      return createImageBitmap(blob, { imageOrientation: 'none' });
    }
    return bitmap;
  }

  function loadPreview(p) {
    if (!p.ready) {
      p.ready = p.state === 'missing' ? Promise.resolve() : schedule(async () => {
        try {
          const bitmap = await decode(p.image);
          const ratio = PREVIEW / Math.max(bitmap.width, bitmap.height);
          if (ratio >= 1) { p.preview = p.full = bitmap; p.small = true; }
          else {
            p.preview = await createImageBitmap(bitmap, { resizeQuality: 'high',
              resizeWidth: Math.max(1, Math.round(bitmap.width * ratio)), resizeHeight: Math.max(1, Math.round(bitmap.height * ratio)) });
            bitmap.close();
          }
          p.state = 'ready';
        } catch (e) { p.state = 'broken'; }
      });
    }
    return p.ready;
  }

  function loadFull(p) {
    if (p.loadingFull || p.small) return;
    p.loadingFull = true;
    schedule(async () => {
      try {
        p.full = await decode(p.image);
        fullPixels += p.full.width * p.full.height;
        const old = [...pictures.values()].filter((q) => q.full && !q.small && q !== p).sort((a, b) => a.used - b.used);
        while (fullPixels > FULL_PIXELS && old.length && old[0].used < frame) {
          const q = old.shift();
          fullPixels -= q.full.width * q.full.height;
          q.full.close(); q.full = null;
          if (q.gray && q.gray.full) q.gray = null;
        }
        p.loadingFull = false;
      } catch (e) { /* 縮小版のまま表示する */ }
    });
  }

  function clearPictures() {
    for (const p of pictures.values()) { if (p.preview) p.preview.close(); if (p.full) p.full.close(); }
    pictures = new Map(); queue = []; fullPixels = 0;
  }

  function grayscale(p, source) {
    const full = source === p.full;
    if (p.gray && p.gray.full === full) return p.gray.canvas;
    const c = document.createElement('canvas');
    c.width = source.width; c.height = source.height;
    const g = c.getContext('2d');
    g.drawImage(source, 0, 0);
    const pixels = g.getImageData(0, 0, c.width, c.height), d = pixels.data;
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = (d[i] * 11 + d[i + 1] * 16 + d[i + 2] * 5) / 32; // qGray
    g.putImageData(pixels, 0, 0);
    p.gray = { full, canvas: c };
    return c;
  }

  // ---------------------------------------------------------------- 描画

  const paths = new WeakMap(); // Pathオブジェクトは不変なので、変換結果を使い回せる
  function toPath2D(path) {
    let p = paths.get(path);
    if (p) return p;
    p = new Path2D();
    const e = path.elements;
    for (let i = 0; i < e.length; i++) {
      const [type, x, y] = e[i];
      if (type === 0) p.moveTo(x, y);
      else if (type === 2 && i + 2 < e.length) { p.bezierCurveTo(x, y, e[i + 1][1], e[i + 1][2], e[i + 2][1], e[i + 2][2]); i += 2; }
      else p.lineTo(x, y);
    }
    paths.set(path, p);
    return p;
  }

  let pending = false;
  function draw() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; paint(); });
  }

  function paint() {
    const ratio = devicePixelRatio || 1;
    const w = innerWidth, h = innerHeight;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!doc) return;
    paintScene(ctx, [view.scale * ratio, 0, 0, view.scale * ratio, view.x * ratio, view.y * ratio], canvas.width, canvas.height);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    paintOverlay();
  }

  function paintScene(g, base, width, height) {
    frame++;
    const visible = mapBox(invert(base), [0, 0, width, height]);
    const visit = (node, alpha) => {
      if (!node.treeBox || !overlaps(node.treeBox, visible)) return;
      const opacity = alpha * node.item.opacity;
      const hidden = g === ctx && ((editing && editing.draft.id === node.item.id) || (cropping && cropping.node.item.id === node.item.id)); // 編集欄が代わりに見えている
      if (node.box && !hidden && overlaps(node.worldBox, visible)) {
        g.save();
        g.globalAlpha = Math.max(0, Math.min(1, opacity));
        const m = mul(base, node.world);
        g.setTransform(...m);
        paintItem(g, node, Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1e-6);
        g.restore();
      }
      for (const child of node.children) visit(child, opacity);
    };
    for (const node of scene.roots) visit(node, 1);
  }

  const DARK = '#141719'; // PureRefのノートとグループの既定の背景

  /** scale: このアイテムの1単位が何画素になるか */
  function paintItem(g, { item, box }, scale) {
    const [l, t, r, b] = box, px = 1 / scale;
    const panel = (color) => {
      g.fillStyle = color ? Note.argb(color) : DARK;
      g.beginPath();
      g.roundRect(l, t, r - l, b - t, Math.min(9 * px, (r - l) / 2, (b - t) / 2));
      g.fill();
    };
    if (item.type === 'group') panel(item.backgroundColor);
    else if (item.type === 'note') {
      panel(item.backgroundColor);
      g.translate(l, t);
      Note.draw(g, Note.layout(item));
    } else if (item.type === 'drawing') {
      g.lineJoin = 'round';
      for (const s of item.strokes) {
        const [alpha, red, green, blue] = s.color.map((c) => c / 257);
        g.strokeStyle = `rgba(${red},${green},${blue},${alpha / 255})`;
        g.lineWidth = s.width;
        g.lineCap = s.style === 2 ? 'square' : 'round';
        g.setLineDash(s.style === 1 ? [s.width * 3, s.width * 2] : []);
        g.stroke(toPath2D(s.path));
      }
    } else if (item.type === 'image') paintImage(g, item, box, scale);
  }

  function paintImage(g, item, [l, t, r, b], scale) {
    const p = pictureOf(item.image);
    p.used = frame;
    const outline = toPath2D(item.bounds);
    if (!p.preview) {
      if (p.state === 'waiting') loadPreview(p);
      g.fillStyle = '#3a3a3a';
      g.fill(outline);
      if (p.state !== 'waiting') {
        const size = Math.min((r - l) / 14, (b - t) / 5);
        const name = p.image && p.image.source ? p.image.source.split(/[\\/]/).pop() : '';
        g.fillStyle = '#bbb'; g.textAlign = 'center';
        g.font = `${size}px system-ui, sans-serif`;
        g.fillText(p.state === 'broken' ? I18n.t('Unsupported image format') : I18n.t('Externally linked image'), (l + r) / 2, (t + b) / 2, r - l);
        g.fillText(name, (l + r) / 2, (t + b) / 2 + size * 1.4, r - l);
      }
    } else {
      const { width, height } = p.image;
      const im = fromQt(item.imageTransform);
      const shown = scale * Math.sqrt(Math.abs(im[0] * im[3] - im[1] * im[2])) * width;
      let source = p.preview;
      if (shown > p.preview.width * 1.1) { if (p.full) source = p.full; else loadFull(p); }
      if (item.flags & 2) source = grayscale(p, source);
      g.save();
      g.clip(outline, item.bounds.fillRule ? 'nonzero' : 'evenodd');
      g.transform(...im);
      g.imageSmoothingEnabled = Boolean(item.flags & 1) || shown < source.width;
      g.imageSmoothingQuality = 'medium';
      g.drawImage(source, 0, 0, width, height);
      g.restore();
    }
    g.strokeStyle = '#000';
    g.lineWidth = 1 / scale;
    g.stroke(outline);
  }

  // ---------------------------------------------------------------- 選択枠

  const toScreen = ([x, y]) => [x * view.scale + view.x, y * view.scale + view.y];
  const toWorld = (x, y) => [(x - view.x) / view.scale, (y - view.y) / view.scale];
  const selectedNodes = () => [...selection].map((id) => scene.nodes.get(id)).filter((n) => n && n.box);

  /** 変形の対象。親が選択されているもの、ロックされているものを除く。 */
  function editableNodes() {
    return [...selection].map((id) => scene.nodes.get(id)).filter((node) => {
      if (!node || node.item.locked || !node.box) return false;
      for (let p = node.parent; p; p = p.parent) if (selection.has(p.item.id)) return false;
      return true;
    });
  }

  /** 変形枠。1つなら傾きに沿わせ、複数なら水平な外接矩形にする。 */
  function gizmo() {
    const nodes = editableNodes();
    if (!nodes.length) return null;
    const matrix = nodes.length === 1 ? nodes[0].world : IDENTITY;
    const box = nodes.length === 1 ? nodes[0].box : union(nodes.map((n) => n.worldBox));
    if (!invert(matrix)) return null;
    const points = corners(box).map(([x, y]) => toScreen(apply(matrix, x, y)));
    const center = [(points[0][0] + points[2][0]) / 2, (points[0][1] + points[2][1]) / 2];
    // 回転の取っ手は、画面でいちばん上にある辺から外向きに出す
    let handle = null;
    for (let i = 0; i < 4; i++) {
      const mid = [(points[i][0] + points[(i + 1) % 4][0]) / 2, (points[i][1] + points[(i + 1) % 4][1]) / 2];
      if (!handle || mid[1] < handle.from[1] - 0.5) handle = { from: mid };
    }
    const dx = handle.from[0] - center[0], dy = handle.from[1] - center[1], length = Math.hypot(dx, dy) || 1;
    handle.at = [handle.from[0] + dx / length * 26, handle.from[1] + dy / length * 26];
    return { nodes, matrix, box, points, handle };
  }

  function paintOverlay() {
    const outline = (points, color, width) => {
      ctx.beginPath();
      points.forEach(([x, y]) => ctx.lineTo(x, y));
      ctx.closePath();
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
    };
    if (cropping) { paintCrop(outline); return; }
    for (const node of editing ? [] : selectedNodes()) {
      const points = corners(node.box).map(([x, y]) => toScreen(apply(node.world, x, y)));
      outline(points, '#0009', 3.5);
      ctx.setLineDash(node.item.locked ? [5, 4] : []);
      outline(points, '#4c9dff', 1.5);
      ctx.setLineDash([]);
    }
    const giz = !drag && !editing && gizmo();
    if (giz) {
      if (giz.nodes.length > 1) outline(giz.points, '#4c9dff', 1);
      ctx.beginPath(); ctx.moveTo(...giz.handle.from); ctx.lineTo(...giz.handle.at);
      ctx.strokeStyle = '#4c9dff'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#fff';
      for (const [x, y] of [...giz.points, giz.handle.at]) {
        ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill(); ctx.stroke();
      }
    }
    if (drag && drag.kind === 'marquee' && drag.moved) {
      const [l, t, r, b] = boxOf([drag.start, drag.now]);
      ctx.fillStyle = '#4c9dff22'; ctx.fillRect(l, t, r - l, b - t);
      ctx.strokeStyle = '#4c9dff'; ctx.lineWidth = 1; ctx.strokeRect(l, t, r - l, b - t);
    }
  }

  // ---------------------------------------------------------------- 当たり判定

  /** 画面上の点にある、いちばん手前のアイテム */
  function hit(x, y) {
    const [wx, wy] = toWorld(x, y);
    const visit = (node) => {
      if (!node.treeBox || !overlaps(grow(node.treeBox, 6 / view.scale), [wx, wy, wx, wy])) return null;
      for (let i = node.children.length - 1; i >= 0; i--) {
        const found = visit(node.children[i]);
        if (found) return found;
      }
      const inverse = node.box && invert(node.world);
      return inverse && contains(node, apply(inverse, wx, wy)) ? node : null;
    };
    for (let i = scene.roots.length - 1; i >= 0; i--) {
      const found = visit(scene.roots[i]);
      if (found) return found;
    }
    return null;
  }

  function contains({ item, box, world }, [x, y]) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (item.type === 'image') return ctx.isPointInPath(toPath2D(item.bounds), x, y);
    if (item.type === 'drawing') {
      const scale = Math.sqrt(Math.abs(world[0] * world[3] - world[1] * world[2])) * view.scale;
      return item.strokes.some((s) => {
        ctx.lineWidth = Math.max(s.width, 10 / scale);
        ctx.setLineDash([]);
        return ctx.isPointInStroke(toPath2D(s.path), x, y);
      });
    }
    return x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
  }

  const ancestry = (node) => { const list = []; for (let n = node; n; n = n.parent) list.unshift(n); return list; };

  /** 閉じたグループの中身を指したときは、グループ全体を選ぶ */
  function resolve(node) {
    return ancestry(node).find((n) => n.item.type === 'group' && n.item.lockMode !== 0 && !entered.has(n.item.id)) || node;
  }

  function handleAt(x, y) {
    const giz = gizmo();
    if (!giz) return null;
    const near = ([px, py]) => Math.hypot(px - x, py - y) <= 10;
    if (near(giz.handle.at)) return { kind: 'rotate', giz };
    const corner = giz.points.findIndex(near);
    return corner < 0 ? null : { kind: 'scale', giz, corner };
  }

  // ---------------------------------------------------------------- 編集

  /** 選択中のアイテムに、ワールド座標での変形 m を加えた items を返す */
  function transformed(nodes, m, list) {
    const changes = new Map();
    for (const node of nodes) {
      const parent = node.parent ? node.parent.world : IDENTITY;
      const inverse = invert(parent);
      if (!inverse) continue;
      const local = mul(mul(mul(inverse, m), parent), node.local);
      if (local.every(Number.isFinite)) changes.set(node.item.id, { ...node.item, transform: toQt(local) });
    }
    return list.map((item) => changes.get(item.id) || item);
  }

  const change = (ids, props) => items.map((item) => (ids.has(item.id) ? { ...item, ...props(item) } : item));

  function withDescendants(ids) {
    const all = new Set();
    const visit = (node) => { all.add(node.item.id); node.children.forEach(visit); };
    for (const id of ids) visit(scene.nodes.get(id));
    return all;
  }

  function flip(x, y) {
    const giz = gizmo();
    if (!giz) return;
    const [l, t, r, b] = giz.box;
    const local = about((l + r) / 2, (t + b) / 2, [x, 0, 0, y, 0, 0]);
    commit(transformed(giz.nodes, mul(mul(giz.matrix, local), invert(giz.matrix)), items));
  }

  function restack(front) {
    const nodes = editableNodes().sort((a, b) => a.item.z - b.item.z);
    if (!nodes.length) return;
    const zs = items.map((i) => i.z);
    const start = front ? zs.reduce((a, b) => Math.max(a, b)) + 1 : zs.reduce((a, b) => Math.min(a, b)) - nodes.length;
    const next = new Map(nodes.map((n, i) => [n.item.id, start + i]));
    commit(change(next, (item) => ({ z: next.get(item.id) })));
  }

  function remove() {
    const nodes = editableNodes();
    if (!nodes.length) return;
    const gone = withDescendants(nodes.map((n) => n.item.id));
    // 空になったグループは画面に出ず、選べもしないので一緒に消す
    for (const node of nodes) {
      for (let p = node.parent; p && p.item.type === 'group' && p.children.every((c) => gone.has(c.item.id)); p = p.parent) gone.add(p.item.id);
    }
    commit(items.filter((item) => !gone.has(item.id)));
  }

  function duplicate() {
    const nodes = editableNodes();
    if (!nodes.length) return;
    const offset = 20 / view.scale;
    let id = 0, z = 0, order = 0;
    for (const item of items) { id = Math.max(id, item.id); z = Math.max(z, item.z); order = Math.max(order, item.order); }
    const tops = new Set(nodes.map((n) => n.item.id));
    const moved = new Map(transformed(nodes, [1, 0, 0, 1, offset, offset], nodes.map((n) => n.item)).map((i) => [i.id, i]));
    const source = [...withDescendants(tops)].map((i) => scene.nodes.get(i).item).sort((a, b) => a.z - b.z);
    const ids = new Map(source.map((item) => [item.id, ++id]));
    const copies = source.map((item) => ({ ...(moved.get(item.id) || item), id: ids.get(item.id), z: ++z,
      parent: tops.has(item.id) ? item.parent : ids.get(item.parent), order: tops.has(item.id) ? ++order : item.order }));
    selection = new Set([...tops].map((i) => ids.get(i)));
    undoStack.push(items); redoStack = [];
    setItems([...items, ...copies]);
  }

  function toggleLock() {
    if (!selection.size) return;
    const locked = [...selection].some((id) => !scene.nodes.get(id).item.locked) ? 1 : 0;
    commit(change(selection, () => ({ locked })));
  }

  function nudge(x, y) {
    const nodes = editableNodes();
    if (nodes.length) commit(transformed(nodes, [1, 0, 0, 1, x, y], items));
  }

  // ---------------------------------------------------------------- 表示位置

  function fit(box) {
    if (!box) return;
    const top = $('bar').offsetHeight, margin = 40;
    const w = Math.max(50, innerWidth - margin * 2), h = Math.max(50, innerHeight - top - margin * 2);
    const bw = Math.max(box[2] - box[0], 1e-3), bh = Math.max(box[3] - box[1], 1e-3);
    const scale = clampScale(Math.min(w / bw, h / bh, 8));
    view = { scale, x: innerWidth / 2 - (box[0] + box[2]) / 2 * scale, y: top + (innerHeight - top) / 2 - (box[1] + box[3]) / 2 * scale };
    refresh();
  }
  const clampScale = (s) => Math.min(100, Math.max(0.001, s));

  function zoomAt(x, y, factor) {
    const scale = clampScale(view.scale * factor), k = scale / view.scale;
    view = { scale, x: x - (x - view.x) * k, y: y - (y - view.y) * k };
    refresh();
  }

  // ---------------------------------------------------------------- ポインター操作

  let spaceDown = false;
  const touches = new Map();
  let rightPress = null;       // 右ボタンを押した位置。動かさずに離したらメニューを出す(動かせば表示の移動)

  // タッチとペンの長押しとダブルタップ。iPadのSafariは長押しでcontextmenuを出さないので、自分で数える。
  // touchstartを止めるのは、長押しで近くの文字が選択されるのを防ぐため(止めるとdblclickも来なくなる)
  const HOLD_TIME = 500, TAP_GAP = 400, TAP_DISTANCE = 30;
  let hold = null;             // 押したまま動いていない間だけ { id, x, y, timer }
  let lastTap = null;          // 直前のタップ { x, y, time }
  let pressedBy = 'mouse';
  const slop = (type) => (type === 'mouse' ? 3 : 8); // 指は止めていても少し動く
  canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

  function endHold() {
    if (hold) clearTimeout(hold.timer);
    hold = null;
  }
  function startHold(e) {
    const second = Boolean(hold);
    endHold();
    pressedBy = e.pointerType || 'mouse';
    if (pressedBy === 'mouse' || e.button !== 0 || second || touches.size) { lastTap = null; return; }
    const { clientX: x, clientY: y } = e;
    hold = { id: e.pointerId, x, y, timer: setTimeout(() => {
      hold = lastTap = null;
      if (busy || cropping) return;
      cancelDrag();
      menuFor(x, y);
    }, HOLD_TIME) };
  }
  canvas.addEventListener('pointermove', (e) => {
    if (hold && e.pointerId === hold.id && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) >= slop(e.pointerType)) { endHold(); lastTap = null; }
  });

  canvas.addEventListener('pointerdown', (e) => {
    startHold(e);
    rightPress = e.button === 2 ? [e.clientX, e.clientY] : null;
    if (!doc || busy) return;
    if (editing) finishEdit();
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    const x = e.clientX, y = e.clientY;
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, [x, y]);
      if (touches.size === 2) { cancelDrag(); drag = { kind: 'pinch' }; return; }
      if (touches.size > 2) return;
    }
    if (drag) return;
    drag = begin(e, x, y);
    drag.start = drag.now = [x, y];
    drag.pointer = e.pointerId;
    refresh();
  });

  /** 指したアイテムから、選ぶべきもののidを決める。関係のないグループからは出る。 */
  function pick(found) {
    const trail = new Set(ancestry(found).map((n) => n.item.id));
    if ([...entered].some((id) => !trail.has(id))) entered = new Set([...entered].filter((id) => trail.has(id)));
    // ロック中のグループの中でも、グループごと選ぶ
    return resolve(found).item.id;
  }

  function begin(e, x, y) {
    if (e.button !== 0 || spaceDown) return { kind: 'pan', view };
    if (cropping) return { kind: 'crop', part: cropPart(x, y), rect: cropping.rect };
    const handle = handleAt(x, y);
    if (handle) return { ...handle, items };
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    const found = hit(x, y);
    if (found) {
      const id = pick(found);
      if (add) { if (!selection.delete(id)) selection.add(id); return { kind: 'none' }; }
      const keep = selection.has(id);
      if (!keep) selection = new Set([id]);
      const nodes = editableNodes();
      return nodes.length ? { kind: 'move', nodes, items, only: keep ? id : null } : { kind: 'none' };
    }
    if (e.pointerType === 'touch') { selection.clear(); return { kind: 'pan', view }; }
    const base = add ? new Set(selection) : new Set();
    if (!add) { selection = new Set(); entered = new Set(); }
    return { kind: 'marquee', base };
  }

  canvas.addEventListener('pointermove', (e) => {
    const x = e.clientX, y = e.clientY;
    if (touches.has(e.pointerId)) {
      if (drag && drag.kind === 'pinch' && touches.size === 2) {
        const other = [...touches].find(([id]) => id !== e.pointerId)[1], old = touches.get(e.pointerId);
        const before = Math.hypot(old[0] - other[0], old[1] - other[1]) || 1, after = Math.hypot(x - other[0], y - other[1]) || 1;
        view = { ...view, x: view.x + (x - old[0]) / 2, y: view.y + (y - old[1]) / 2 };
        zoomAt((x + other[0]) / 2, (y + other[1]) / 2, after / before);
      }
      touches.set(e.pointerId, [x, y]);
    }
    if (!drag) { updateCursor(x, y); return; }
    if (drag.kind === 'pinch' || drag.kind === 'none' || e.pointerId !== drag.pointer) return;
    if (!drag.moved && Math.hypot(x - drag.start[0], y - drag.start[1]) < slop(e.pointerType)) return;
    drag.moved = true;
    drag.now = [x, y];
    const dx = x - drag.start[0], dy = y - drag.start[1];
    if (drag.kind === 'pan') { view = { ...drag.view, x: drag.view.x + dx, y: drag.view.y + dy }; refresh(); return; }
    if (drag.kind === 'marquee') { marquee(); refresh(); return; }
    if (drag.kind === 'crop') { moveCrop(x, y); refresh(); return; }
    let m = null;
    if (drag.kind === 'move') {
      m = [1, 0, 0, 1, dx / view.scale, dy / view.scale];
      if (e.shiftKey) m[Math.abs(dx) > Math.abs(dy) ? 5 : 4] = 0;
    } else if (drag.kind === 'rotate') m = rotation(drag, x, y, e.shiftKey);
    else m = scaling(drag, x, y, e.shiftKey, e.altKey);
    const nodes = drag.nodes || drag.giz.nodes;
    if (m) setItems(transformed(nodes, m, drag.items));
  });

  function rotation({ giz, start }, x, y, snap) {
    const [l, t, r, b] = giz.box;
    const [cx, cy] = apply(giz.matrix, (l + r) / 2, (t + b) / 2), [sx, sy] = toScreen([cx, cy]);
    let angle = Math.atan2(y - sy, x - sx) - Math.atan2(start[1] - sy, start[0] - sx);
    if (snap) {
      // 1つだけなら、仕上がりの角度を15度の倍数にそろえる
      const now = giz.nodes.length === 1 ? Math.atan2(giz.matrix[1], giz.matrix[0]) : 0;
      const unit = Math.PI / 12;
      angle = Math.round((now + angle) / unit) * unit - now;
    }
    const c = Math.cos(angle), s = Math.sin(angle);
    return about(cx, cy, [c, s, -s, c, 0, 0]);
  }

  function scaling({ giz, corner, start }, x, y, free, centered) {
    const inverse = invert(giz.matrix), points = corners(giz.box);
    const from = points[corner], opposite = points[(corner + 2) % 4];
    const anchor = centered ? [(from[0] + opposite[0]) / 2, (from[1] + opposite[1]) / 2] : opposite;
    const [ax, ay] = apply(inverse, ...toWorld(...start)), [bx, by] = apply(inverse, ...toWorld(x, y));
    const w = from[0] - anchor[0], h = from[1] - anchor[1];
    const dx = bx - ax, dy = by - ay;
    let sx, sy;
    if (free) { sx = 1 + dx / w; sy = 1 + dy / h; }
    else sx = sy = 1 + (dx * w + dy * h) / (w * w + h * h); // 対角線方向の動きだけを使う
    // 裏返しや大きさ0は避ける(反転は専用の操作で行う)
    const least = 0.01;
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
    return mul(mul(giz.matrix, about(anchor[0], anchor[1], [Math.max(least, sx), 0, 0, Math.max(least, sy), 0, 0])), inverse);
  }

  function marquee() {
    const box = boxOf([toWorld(...drag.start), toWorld(...drag.now)]);
    selection = new Set(drag.base);
    for (const node of scene.nodes.values()) {
      if (node.worldBox && node.item.type !== 'group' && overlaps(node.worldBox, box)) selection.add(resolve(node).item.id);
    }
  }

  function endDrag(e) {
    touches.delete(e.pointerId);
    if (!drag) return;
    if (drag.kind === 'pinch') { if (!touches.size) drag = null; return; }
    if (e.pointerId !== drag.pointer) return;
    const done = drag;
    drag = null;
    if (done.items && items !== done.items) { undoStack.push(done.items); redoStack = []; }
    else if (done.kind === 'move' && done.only !== null && !done.moved) selection = new Set([done.only]);
    refresh();
  }
  function cancelDrag() {
    if (!drag) return;
    const { items: before } = drag;
    drag = null;
    if (before && before !== items) setItems(before);
    refresh();
  }
  canvas.addEventListener('pointerup', (e) => {
    const still = e.button === 2 && rightPress && !(drag && drag.moved)
      && Math.hypot(e.clientX - rightPress[0], e.clientY - rightPress[1]) < 3;
    rightPress = null;
    const tapped = hold && hold.id === e.pointerId;
    if (tapped) endHold();
    endDrag(e);
    if (still) menuFor(e.clientX, e.clientY);
    if (!tapped) return;
    const tap = { x: e.clientX, y: e.clientY, time: performance.now() }, before = lastTap;
    const double = before && tap.time - before.time < TAP_GAP && Math.hypot(tap.x - before.x, tap.y - before.y) < TAP_DISTANCE;
    lastTap = double ? null : tap;
    if (double) openAt(tap.x, tap.y);
  });
  canvas.addEventListener('pointercancel', (e) => { endHold(); lastTap = null; touches.delete(e.pointerId); cancelDrag(); });
  // メニューは、右ボタンはpointerupで、長押しはstartHoldで出す(このイベントが来る時期はOSによって違う)
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('dblclick', (e) => { if (pressedBy === 'mouse') openAt(e.clientX, e.clientY); });

  /** ダブルクリックかダブルタップ。ノートは編集し、グループは中のものを選ぶ。 */
  function openAt(x, y) {
    if (!doc || busy || cropping) return;
    const found = hit(x, y);
    if (!found) return;
    const target = resolve(found);
    if (target.item.type === 'note') { selection = new Set([target.item.id]); edit(); return; }
    if (target.item.type !== 'group' || target === found) return;
    entered.add(target.item.id);
    selection = new Set([resolve(found).item.id]);
    refresh();
  }

  for (const target of [canvas, $('editor')]) target.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!doc || (drag && drag.kind !== 'none')) return;
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    zoomAt(e.clientX, e.clientY, Math.exp(-Math.max(-300, Math.min(300, e.deltaY * unit)) * (e.ctrlKey ? 0.01 : 0.0018)));
  }, { passive: false });

  function updateCursor(x, y) {
    if (!doc) { canvas.style.cursor = ''; return; }
    const handle = !spaceDown && !cropping && handleAt(x, y);
    let cursor = 'default';
    if (spaceDown) cursor = 'grab';
    else if (cropping) { const part = cropPart(x, y); cursor = !part ? 'default' : part[0] && part[1] ? 'crosshair' : part[0] || part[1] ? 'pointer' : 'move'; }
    else if (handle && handle.kind === 'rotate') cursor = 'crosshair';
    else if (handle) {
      const a = handle.giz.points[handle.corner], b = handle.giz.points[(handle.corner + 2) % 4];
      cursor = (a[0] - b[0]) * (a[1] - b[1]) > 0 ? 'nwse-resize' : 'nesw-resize';
    } else if (hit(x, y)) cursor = 'move';
    canvas.style.cursor = cursor;
  }

  // ---------------------------------------------------------------- ファイル

  const FILE_TYPES = [{ description: 'PureRef', accept: { 'application/octet-stream': ['.pur'] } }];
  const aborted = (e) => e && e.name === 'AbortError';

  async function working(label, failed, task) {
    if (busy) return;
    busy = true;
    $('busy').firstElementChild.textContent = label;
    $('busy').hidden = false;
    // 重い処理の前に、表示を画面に出す(裏のタブではrAFが止まるので時間でも抜ける)
    await new Promise((done) => { requestAnimationFrame(() => setTimeout(done)); setTimeout(done, 200); });
    try { return await task(); } catch (e) {
      console.error(e);
      say(`${failed}\n${e.message}`);
    } finally { busy = false; $('busy').hidden = true; refresh(); }
  }

  async function open() {
    if (busy || !(await confirmDiscard())) return;
    if (!window.showOpenFilePicker) { $('picker').click(); return; }
    try {
      const [handle] = await showOpenFilePicker({ types: FILE_TYPES });
      await load(await handle.getFile(), handle);
    } catch (e) { if (!aborted(e)) say(`${t('Cannot open the file.')}\n${e.message}`); }
  }

  const load = (file, handle) => working(t('Loading…'), t('Could not load the file.'), async () => {
    await Pur.init();
    const next = Pur.read(new Uint8Array(await file.arrayBuffer()));
    cancelDrag();
    clearPictures();
    doc = next; fileName = file.name; fileHandle = handle || null; fileModified = file.lastModified;
    undoStack = []; redoStack = []; selection = new Set(); entered = new Set();
    savedItems = doc.items; // setItems() が未保存の印も描くので、先に決める
    setItems(doc.items);
    fit(scene.box);
    const linked = [...doc.images.values()].filter((i) => !i.data).length;
    const notes = [...doc.warnings];
    if (linked) notes.push(t('Externally linked images: {0}. A browser cannot read them, so only their frames are shown (they are kept when you save).', linked));
    if (notes.length) say(notes.join('\n')); else $('message').hidden = true;
  });

  async function confirmDiscard() {
    return !isDirty() || ask(t('You have unsaved changes. Discard them and continue?'), t('Discard changes'));
  }

  function ask(text, ok) {
    const dialog = $('confirm');
    dialog.querySelector('p').textContent = text;
    $('ok').textContent = ok;
    dialog.showModal();
    // closeイベントは次の描画まで遅れることがあるので、ボタンはsubmitで受ける。Escはcancelで届く。
    return new Promise((done) => {
      dialog.onsubmit = (e) => done(e.submitter.value === 'ok');
      dialog.oncancel = () => done(false);
    });
  }

  /** 保存する内容を作り、読み直して照合する。食い違いがあれば例外にして、ファイルには触れない。 */
  async function build() {
    const target = { ...doc, items };
    if (items !== doc.items) {
      target.metadata = { ...doc.metadata, sceneRect: null }; // PureRefに計算させる
      target.thumbnail = await thumbnail();
    }
    const bytes = Pur.write(target);
    const problems = Pur.check(bytes, target);
    if (problems.length) throw new Error(t('Saving was stopped because the written data did not match the board.') + '\n' + problems.slice(0, 5).join('\n'));
    return bytes;
  }

  async function thumbnail() {
    if (!scene.box) return null;
    await Promise.all(items.filter((i) => i.type === 'image').map((i) => loadPreview(pictureOf(i.image))));
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d'), [l, t, r, b] = scene.box;
    g.fillStyle = '#1e1e1e'; g.fillRect(0, 0, 256, 256);
    const s = 240 / Math.max(r - l, b - t, 1e-3);
    paintScene(g, [s, 0, 0, s, 128 - (l + r) / 2 * s, 128 - (t + b) / 2 * s], 256, 256);
    // toBlob() は画面が隠れていると待たされる。小さいので同期で書き出す。
    return Uint8Array.from(atob(c.toDataURL('image/jpeg', 0.85).split(',')[1]), (ch) => ch.charCodeAt(0));
  }

  const pause = (ms) => new Promise((done) => setTimeout(done, ms));
  async function holds(file, bytes) {
    if (file.size !== bytes.length) return false;
    const actual = new Uint8Array(await file.arrayBuffer());
    return actual.every((v, i) => v === bytes[i]);
  }

  /**
   * ファイルに書き、読み直して一致を確かめる。書き込み後の File を返す。
   * 同期ソフトやウイルス対策などが同時にファイルを触ると、ブラウザは一時的なエラーを返すことがある。
   * その場合は少し待ってやり直す。close() するまで元のファイルは書き換わらない。
   * modified: 書き込む前の更新日時。待つ間に変わっていたら、他の変更を消さないよう中止する(nullなら調べない)。
   */
  async function store(handle, bytes, modified) {
    const TEMPORARY = ['InvalidStateError', 'NoModificationAllowedError', 'NotReadableError', 'UnknownError'];
    for (let attempt = 0; ; attempt++) {
      let failure = null, stream = null;
      try {
        stream = await handle.createWritable();
        await stream.write(bytes);
        await stream.close();
      } catch (e) {
        failure = e;
        console.warn(`保存 ${attempt + 1}回目:`, e);
        if (stream) await stream.abort().catch(() => {});
      }
      // エラーが出ても書けていることがあるので、結果はファイルの中身で判断する
      let file = null, same = null;
      for (let i = 0; i < 3 && same === null; i++) {
        if (i) await pause(300);
        try { file = await handle.getFile(); same = await holds(file, bytes); } catch (e) { console.warn('読み直し:', e); }
      }
      if (same) return file;
      if (!failure) throw new Error(same === null ? t('The file was written, but it could not be read back to verify it. Please save again.') : t('The file does not match what was written. Save again, or use “Save as”.'));
      if (modified !== null && file && file.lastModified !== modified) throw new Error(t('Another app changed this file while it was being saved. If you save again, you will be asked whether to overwrite it.'));
      if (!TEMPORARY.includes(failure.name) || attempt === 4) {
        throw new Error(`${t('Could not write to the file. Your changes are still here. Check that no other app is using the file and save again, or use “Save as”.')}\n(${failure.name})`);
      }
      await pause(250 * 2 ** attempt);
    }
  }

  async function save(asNew) {
    if (!doc || busy || drag) return;
    let handle = asNew ? null : fileHandle, modified = null;
    try {
      if (handle) {
        const file = await handle.getFile().catch(() => null);
        if (file && file.lastModified !== fileModified
          && !(await ask(t('“{0}” has been changed by another app since you opened it. Overwriting it will lose those changes.', fileName), t('Overwrite')))) return;
        if (doc.warnings.length
          && !(await ask(`${t('This file has the problems below. Overwriting it cannot be undone. “Save as” keeps the original file.')}\n\n${doc.warnings.join('\n')}`, t('Overwrite')))) return;
        modified = file && file.lastModified;
        // 許可の確認はクリック直後でないと出せないので、重い処理より先に行う
        if (handle.requestPermission && await handle.requestPermission({ mode: 'readwrite' }) !== 'granted') return;
      } else if (window.showSaveFilePicker) {
        handle = await showSaveFilePicker({ types: FILE_TYPES, suggestedName: fileName });
      }
    } catch (e) { if (!aborted(e)) say(`${t('Cannot save the file.')}\n${e.message}`); return; }

    await working(t('Saving…'), t('Could not save the file.'), async () => {
      const bytes = await build();
      if (handle) {
        const file = await store(handle, bytes, modified);
        fileHandle = handle; fileName = file.name; fileModified = file.lastModified;
      } else {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([bytes]));
        link.download = fileName;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }
      doc = { ...doc, checksum: Pur.checksumOf(bytes), warnings: [] };
      savedItems = items;
      // Androidでは、保存先を選ぶ画面で拡張子が付かないことがある
      if (handle && !/\.pur$/i.test(fileName)) say(t('Saved to “{0}”. The name does not end in “.pur”, so rename the file before opening it in PureRef.', fileName));
      else say(handle ? t('Saved to “{0}”.', fileName) : t('Downloaded “{0}”.', fileName), 4000);
    });
  }

  $('picker').addEventListener('change', () => {
    const [file] = $('picker').files;
    $('picker').value = '';
    if (file) load(file, null);
  });

  addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dropping'); });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
  addEventListener('drop', async (e) => {
    e.preventDefault();
    document.body.classList.remove('dropping');
    const file = e.dataTransfer.files[0], item = e.dataTransfer.items[0];
    if (busy) return;
    if (!file) {
      if (e.dataTransfer.types.includes('text/uri-list')) say(t('Images on this page cannot be added by dropping them. Right-click the image to copy it, then paste it here.'));
      return;
    }
    settle();
    if (!/\.pur$/i.test(file.name)) { addImages([...e.dataTransfer.files], [e.clientX, e.clientY]); return; }
    // ハンドルの取得はイベントの処理中に始める必要がある
    const pendingHandle = item && item.getAsFileSystemHandle ? item.getAsFileSystemHandle().catch(() => null) : null;
    const handle = await pendingHandle;
    if (await confirmDiscard()) load(file, handle);
  });

  // ---------------------------------------------------------------- 新規作成と画像の追加

  function startDocument() {
    cancelDrag();
    clearPictures();
    doc = Pur.create(); fileName = `${t('Untitled')}.pur`; fileHandle = null;
    undoStack = []; redoStack = []; selection = new Set(); entered = new Set(); editing = cropping = null;
    view = { x: innerWidth / 2, y: innerHeight / 2, scale: 1 };
    savedItems = doc.items; // setItems() が未保存の印も描くので、先に決める
    setItems(doc.items);
    $('message').hidden = true;
  }

  async function create() {
    if (!(await confirmDiscard())) return;
    await working(t('Preparing…'), t('Could not get ready.'), () => Pur.init());
    startDocument();
  }

  /** at: 画面上の位置。そこを中心に並べる。 */
  const addImages = (files, at) => working(t('Adding images…'), t('Could not add the images.'), async () => {
    await Pur.init();
    const added = [], failed = [];
    for (const file of files) {
      try { added.push({ name: file.name.replace(/\.[^.]*$/, ''), source: file.name, ...await Picture.prepare(file) }); }
      catch (e) { failed.push(file.name); }
    }
    if (added.length) {
      if (!doc) startDocument();
      const first = !items.length;
      const [cx, cy] = first ? [0, 0] : toWorld(...at);
      const target = { ...doc, items: [...items] }; // images は共有する(使わない画像は保存時に省かれる)
      const ids = new Set();
      for (const [p, x, y] of arrange(added)) {
        const [a, b, c, d] = p.matrix;
        const item = Pur.newItem(target, 'image', {
          image: Pur.addImage(target, p), name: p.name, transform: toQt([a, b, c, d, cx + x, cy + y]),
          playbackState: p.animated ? 3 : 0,
        });
        target.items.push(item);
        ids.add(item.id);
      }
      selection = ids;
      undoStack.push(items); redoStack = [];
      setItems(target.items);
      if (first || added.length > 1) fit(scene.box);
    }
    if (failed.length) say(`${t('These files could not be read as images:')}\n${failed.join('\n')}`);
  });

  /** 全体が横長の長方形になるよう、行に分けて並べる。[[画像, 中心x, 中心y], ...] */
  function arrange(list) {
    return pack(list.map((p) => ({ p, w: p.matrix[0] ? p.width : p.height, h: p.matrix[0] ? p.height : p.width })));
  }

  /** sized: [{ p, w, h }, ...] */
  function pack(sized) {
    const gap = 10;
    const limit = Math.max(...sized.map((s) => s.w), Math.sqrt(sized.reduce((sum, s) => sum + s.w * s.h, 0) * 1.6));
    let x = 0, y = 0, row = 0, right = 0;
    for (const s of sized) {
      if (x && x + s.w > limit) { x = 0; y += row + gap; row = 0; }
      s.x = x + s.w / 2; s.y = y + s.h / 2;
      x += s.w + gap; row = Math.max(row, s.h); right = Math.max(right, x - gap);
    }
    return sized.map((s) => [s.p, s.x - right / 2, s.y - (y + row) / 2]);
  }

  let mouse = null; // 貼り付ける位置
  addEventListener('pointermove', (e) => { mouse = [e.clientX, e.clientY]; });
  const pasteAt = () => mouse && document.elementFromPoint(...mouse) === canvas ? mouse : [innerWidth / 2, innerHeight / 2];

  addEventListener('paste', async (e) => {
    if (editing || busy || drag || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    addPasted([...e.clipboardData.files], e.clipboardData.getData('text/plain'), pasteAt());
  });

  async function addPasted(files, text, at) {
    settle();
    if (files.length) { addImages(files, at); return; }
    if (!text.trim()) return;
    await working(t('Preparing…'), t('Could not get ready.'), () => Pur.init());
    addNote(text, at);
    finishEdit();
  }

  /**
   * 貼り付けの命令で、Ctrl+Vと同じpasteイベントを起こして中身を受け取る。使えるのはSafariなど。
   * iPadのSafariは、clipboard.read()ではPNGとSVGの画像しか渡さない(JPEGやHEICが抜ける)ため。
   * クリックの処理中に呼ぶこと。使えないブラウザなら null、許可されなければ { denied: true }。
   */
  function pasteByCommand() {
    let got = { denied: true };
    const allow = (e) => e.preventDefault(); // 編集欄の外でも貼り付けられることをSafariに伝える
    const take = (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      got = { files: [...e.clipboardData.files], text: e.clipboardData.getData('text/plain') };
    };
    addEventListener('beforepaste', allow, true);
    addEventListener('paste', take, true);
    try {
      if (!document.queryCommandSupported('paste') || !document.queryCommandEnabled('paste')) return null;
      document.execCommand('paste'); // 「ペースト」の吹き出しが押されるまで、ここで待つ
      return got;
    } finally {
      removeEventListener('beforepaste', allow, true);
      removeEventListener('paste', take, true);
    }
  }

  /** メニューからの貼り付け。ブラウザが使用許可を求めることがある。clipboard.read()では、コピーしたファイルは読めない。 */
  async function paste() {
    const at = menuAt || pasteAt();
    const got = pasteByCommand();
    if (got) {
      if (got.denied) say(t('The clipboard could not be read. Allow clipboard access for this page in the browser, or press Ctrl+V instead.'));
      else if (!got.files.length && !got.text.trim()) say(t('There is no image or text to paste. If you copied image files, press Ctrl+V instead.'));
      else await addPasted(got.files, got.text, at);
      return;
    }
    const files = [];
    let text = '';
    if (!navigator.clipboard || !navigator.clipboard.read) { say(t('This browser cannot paste from the menu. Press Ctrl+V instead.')); return; }
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((name) => name.startsWith('image/'));
        if (type) files.push(new File([await item.getType(type)], `image.${type.slice(6).replace(/\W.*/, '')}`, { type }));
        else if (item.types.includes('text/plain')) text += await (await item.getType('text/plain')).text();
      }
    } catch (e) {
      say(t('The clipboard could not be read. Allow clipboard access for this page in the browser, or press Ctrl+V instead.'));
      return;
    }
    if (editing || busy || drag || document.querySelector('dialog[open]')) return; // 許可を待つ間に別の操作が始まった
    if (!files.length && !text.trim()) { say(t('There is no image or text to paste. If you copied image files, press Ctrl+V instead.')); return; }
    await addPasted(files, text, at);
  }

  let imagesAt = null; // メニューから選んだときは、右クリックした位置に置く
  $('images').addEventListener('change', () => {
    const files = [...$('images').files];
    $('images').value = '';
    if (files.length) addImages(files, imagesAt || [innerWidth / 2, innerHeight / 2]);
  });

  // ---------------------------------------------------------------- 切り抜き
  //
  // 画像のデータは変えず、表示する範囲(bounds)だけを変える。枠は画素の座標で持つ。

  function crop() {
    const [node] = editableNodes();
    if (selection.size !== 1 || !node || node.item.type !== 'image') return;
    const { image } = pictureOf(node.item.image);
    const matrix = mul(node.world, fromQt(node.item.imageTransform)), inverse = invert(fromQt(node.item.imageTransform));
    if (!image || !image.width || !invert(matrix) || !inverse) { say(t('This image cannot be cropped.')); return; }
    cropping = { node, matrix, size: [image.width, image.height], rect: mapBox(inverse, node.box), touched: false };
    refresh();
  }

  function finishCrop() {
    if (!cropping) return;
    const { node, rect, touched } = cropping;
    cropping = null;
    if (!touched) { refresh(); return; }
    const m = fromQt(node.item.imageTransform), points = corners(rect).map(([x, y]) => apply(m, x, y));
    const bounds = { elements: [...points, points[0]].map(([x, y], i) => [i ? 1 : 0, x, y]), start: 0, fillRule: 0 };
    commit(change(new Set([node.item.id]), () => ({ bounds })));
  }
  function cancelCrop() { cropping = null; drag = null; refresh(); }
  /** 編集中のものを確定する */
  function settle() { if (editing) finishEdit(); if (cropping) finishCrop(); }

  const cropScreen = () => corners(cropping.rect).map(([x, y]) => toScreen(apply(cropping.matrix, x, y)));

  /** 指した所にある部分。[横, 縦] で -1=左・上、1=右・下、0=動かさない。[0,0]は枠全体。外なら null */
  function cropPart(x, y) {
    const p = cropScreen(), near = (q, r) => Math.hypot(q[0] - x, q[1] - y) <= r;
    const corner = p.findIndex((q) => near(q, 12));
    if (corner >= 0) return [[-1, -1], [1, -1], [1, 1], [-1, 1]][corner];
    for (let i = 0; i < 4; i++) {
      const a = p[i], b = p[(i + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      if (near([a[0] + dx * t, a[1] + dy * t], 8)) return [[0, -1], [1, 0], [0, 1], [-1, 0]][i];
    }
    const [px, py] = apply(invert(cropping.matrix), ...toWorld(x, y)), [l, t, r, b] = cropping.rect;
    return px >= l && px <= r && py >= t && py <= b ? [0, 0] : null;
  }

  function moveCrop(x, y) {
    if (!drag.part) return;
    const inverse = invert(cropping.matrix), [w, h] = cropping.size;
    const from = apply(inverse, ...toWorld(...drag.start)), to = apply(inverse, ...toWorld(x, y));
    const [l, t, r, b] = drag.rect, [px, py] = drag.part, clamp = (v, low, high) => Math.min(high, Math.max(low, v));
    const axis = (low, high, side, d, size) => {
      if (px === 0 && py === 0) { const move = clamp(Math.round(d), -low, size - high); return [low + move, high + move]; }
      const least = Math.min(1, size);
      if (side < 0) return [clamp(Math.round(low + d), 0, high - least), high];
      if (side > 0) return [low, clamp(Math.round(high + d), low + least, size)];
      return [low, high];
    };
    const [nl, nr] = axis(l, r, px, to[0] - from[0], w), [nt, nb] = axis(t, b, py, to[1] - from[1], h);
    cropping.rect = [nl, nt, nr, nb];
    cropping.touched = true;
  }

  function paintCrop(outline) {
    const ratio = devicePixelRatio || 1, { node, size, rect } = cropping;
    ctx.fillStyle = '#000a';
    ctx.fillRect(0, 0, innerWidth, innerHeight);
    const m = mul([view.scale * ratio, 0, 0, view.scale * ratio, view.x * ratio, view.y * ratio], node.world);
    const im = fromQt(node.item.imageTransform), scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1e-6;
    const show = (box, alpha) => {
      const points = corners(box).map(([x, y]) => apply(im, x, y));
      const bounds = { elements: [...points, points[0]].map(([x, y], i) => [i ? 1 : 0, x, y]), start: 0, fillRule: 0 };
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.setTransform(...m);
      paintImage(ctx, { ...node.item, bounds }, boxOf(points), scale);
      ctx.restore();
    };
    show([0, 0, ...size], 0.35);
    show(rect, 1);
    const p = cropScreen();
    outline(p, '#000', 3.5);
    outline(p, '#fff', 1.5);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
    for (let i = 0; i < 4; i++) {
      const a = p[i], b = p[(i + 1) % 4];
      for (const [x, y] of [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]]) {
        ctx.beginPath(); ctx.rect(x - 4.5, y - 4.5, 9, 9); ctx.fill(); ctx.stroke();
      }
    }
  }
  $('cropDone').addEventListener('click', () => { finishCrop(); canvas.focus(); });
  $('cropCancel').addEventListener('click', () => { cancelCrop(); canvas.focus(); });
  $('cropAll').addEventListener('click', () => { cropping.rect = [0, 0, ...cropping.size]; cropping.touched = true; canvas.focus(); refresh(); });

  // ---------------------------------------------------------------- グループ

  function group() {
    const nodes = editableNodes();
    if (nodes.length < 2) return;
    // 全部が同じ親の中にあれば、その中に作る
    const parent = nodes.every((n) => n.parent === nodes[0].parent) ? nodes[0].parent : null;
    const base = parent ? parent.world : IDENTITY, inverse = invert(base);
    if (!inverse) return;
    const box = union(nodes.map((n) => mapBox(mul(inverse, n.world), n.box)));
    const local = [1, 0, 0, 1, (box[0] + box[2]) / 2, (box[1] + box[3]) / 2], toLocal = invert(mul(base, local));
    const top = Math.max(...nodes.map((n) => n.item.z));
    const target = Pur.newItem({ ...doc, items }, 'group', { parent: parent ? parent.item.id : -1, transform: toQt(local),
      z: top, order: Math.min(...nodes.map((n) => n.item.order)) });
    const inside = new Map(nodes.map((n) => [n.item.id, { ...n.item, parent: target.id, transform: toQt(mul(toLocal, n.world)) }]));
    const next = [...items.map((item) => inside.get(item.id) || item), target];
    selection = new Set([target.id]);
    commit(dropEmptyGroups(next, nodes));
  }

  /** nodes が抜けたことで空になったグループを除く */
  function dropEmptyGroups(list, nodes) {
    for (const node of nodes) {
      for (let p = node.parent; p && p.item.type === 'group' && !list.some((i) => i.parent === p.item.id); p = p.parent) {
        const { id } = p.item;
        list = list.filter((i) => i.id !== id);
      }
    }
    return list;
  }

  function ungroup() {
    const groups = editableNodes().filter((n) => n.item.type === 'group');
    if (!groups.length) return;
    const changes = new Map(), gone = new Set(), chosen = new Set(selection);
    for (const node of groups) {
      const { z, order, opacity, parent, id } = node.item, n = node.children.length;
      // 中身を、グループがあった重ね順の位置に順番どおり入れる
      const above = (node.parent ? node.parent.children : scene.roots).map((s) => s.item.z).filter((v) => v > z);
      const room = (above.length ? Math.min(...above) : z + 1) - z;
      const listed = [...node.children].sort((a, b) => a.item.order - b.item.order);
      node.children.forEach((child, i) => {
        changes.set(child.item.id, { ...child.item, parent, transform: toQt(mul(node.local, child.local)),
          opacity: child.item.opacity * opacity, z: z + room * i / n, order: order + listed.indexOf(child) / n });
        chosen.add(child.item.id);
      });
      gone.add(id); chosen.delete(id); entered.delete(id);
    }
    selection = chosen;
    // 選択は setItems が、存在するものだけに絞る
    commit(items.filter((i) => !gone.has(i.id)).map((i) => changes.get(i.id) || i));
  }

  // ---------------------------------------------------------------- 整列(傾いたものは、水平な外接矩形で数える)

  /** place(node) が返すワールド座標での変形を、それぞれに加える */
  function arrangeNodes(least, place) {
    const nodes = editableNodes();
    if (nodes.length < least) return;
    const moves = place(nodes);
    commit(nodes.reduce((list, node, i) => transformed([node], moves[i], list), items));
  }
  const shift = (x, y) => [1, 0, 0, 1, x, y];

  /** axis: 0=横 1=縦、side: 0=始まり 0.5=中央 1=終わり */
  const align = (axis, side) => arrangeNodes(2, (nodes) => {
    const at = (box) => box[axis] + (box[axis + 2] - box[axis]) * side, goal = at(union(nodes.map((n) => n.worldBox)));
    return nodes.map((n) => { const d = goal - at(n.worldBox); return axis ? shift(0, d) : shift(d, 0); });
  });

  const spread = (axis) => arrangeNodes(3, (nodes) => {
    const length = (n) => n.worldBox[axis + 2] - n.worldBox[axis], middle = (n) => n.worldBox[axis] + n.worldBox[axis + 2];
    const sorted = [...nodes].sort((a, b) => middle(a) - middle(b)), all = union(nodes.map((n) => n.worldBox));
    const gap = (all[axis + 2] - all[axis] - nodes.reduce((sum, n) => sum + length(n), 0)) / (nodes.length - 1);
    const moves = new Map();
    let at = all[axis];
    for (const n of sorted) { const d = at - n.worldBox[axis]; moves.set(n, axis ? shift(0, d) : shift(d, 0)); at += length(n) + gap; }
    return nodes.map((n) => moves.get(n));
  });

  /** 縦横比を保ったまま、平均の大きさにそろえる */
  const sameSize = (axis) => arrangeNodes(2, (nodes) => {
    const length = (n) => n.worldBox[axis + 2] - n.worldBox[axis];
    const goal = nodes.reduce((sum, n) => sum + length(n), 0) / nodes.length;
    return nodes.map((n) => {
      const s = length(n) ? goal / length(n) : 1, [l, t, r, b] = n.worldBox;
      return about((l + r) / 2, (t + b) / 2, [s, 0, 0, s, 0, 0]);
    });
  });

  const packSelection = () => arrangeNodes(2, (nodes) => {
    const box = union(nodes.map((n) => n.worldBox)), cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
    const center = (n) => [(n.worldBox[0] + n.worldBox[2]) / 2, (n.worldBox[1] + n.worldBox[3]) / 2];
    // 今の並びをなるべく保つため、上の段から左から順に詰める
    const row = nodes.reduce((sum, n) => sum + n.worldBox[3] - n.worldBox[1], 0) / nodes.length / 2;
    const rows = [];
    for (const n of [...nodes].sort((a, b) => center(a)[1] - center(b)[1])) {
      const last = rows[rows.length - 1];
      if (last && center(n)[1] - center(last[0])[1] < row) last.push(n); else rows.push([n]);
    }
    const sorted = rows.flatMap((r) => r.sort((a, b) => center(a)[0] - center(b)[0]));
    const moves = new Map(pack(sorted.map((p) => ({ p, w: p.worldBox[2] - p.worldBox[0], h: p.worldBox[3] - p.worldBox[1] })))
      .map(([n, x, y]) => [n, shift(cx + x - center(n)[0], cy + y - center(n)[1])]));
    return nodes.map((n) => moves.get(n));
  });

  // ---------------------------------------------------------------- 見た目

  const selectedImages = () => [...withDescendants(editableNodes().map((n) => n.item.id))]
    .map((id) => scene.nodes.get(id).item).filter((item) => item.type === 'image');

  function toggleGray() {
    const images = selectedImages();
    if (!images.length) return;
    const on = images.some((item) => !(item.flags & 2));
    commit(change(new Set(images.map((i) => i.id)), (item) => ({ flags: on ? item.flags | 2 : item.flags & ~2 })));
  }

  let opacityBefore = null; // つまみを動かしている間は履歴に積まない
  $('opacity').addEventListener('input', () => {
    if (!opacityBefore) opacityBefore = items;
    const value = Number($('opacity').value) / 100;
    setItems(change(new Set(editableNodes().map((n) => n.item.id)), () => ({ opacity: value })));
  });
  $('opacity').addEventListener('change', () => {
    if (opacityBefore) { undoStack.push(opacityBefore); redoStack = []; opacityBefore = null; }
    canvas.focus();
    refresh();
  });

  // ---------------------------------------------------------------- ノートの編集
  //
  // 編集中は items を変えず、draft に溜めて finishEdit() で一度に反映する(元に戻すのも1回で済む)。
  // 文字の量で大きさが変わっても左上が動かないように、中心を原点とする位置を最後に計算し直す。

  const editor = $('editor');

  function addNote(text, at) {
    if (!doc) startDocument();
    const [x, y] = toWorld(...at);
    // 極端に拡大・縮小しているときは、画面で読める大きさにする
    const s = view.scale < 0.4 || view.scale > 3 ? 1 / view.scale : 1;
    const draft = Pur.newItem({ ...doc, items }, 'note', { transform: toQt([s, 0, 0, s, x, y]) });
    startEdit({ draft, isNew: true, parent: IDENTITY, corner: [0, 0] });
    if (text) {
      insertText(text);
      // 長い文章は折り返す
      if (editor.offsetWidth > 640) { editing.draft.fixedSize = [640, -1]; placeEditor(); }
    }
  }

  async function edit() {
    const [node] = editableNodes();
    if (selection.size !== 1 || !node || node.item.type !== 'note' || !invert(node.world)) return;
    if (/<(table|img|hr)\b/i.test(node.item.text)
      && !(await ask(t('This note contains tables or images that cannot be edited here. They will be lost if you edit it.'), t('Edit anyway')))) return;
    startEdit({ draft: { ...node.item }, isNew: false, parent: node.parent ? node.parent.world : IDENTITY, corner: [node.box[0], node.box[1]] });
  }

  function startEdit(state) {
    editing = state;
    const { draft } = editing;
    editing.touched = false;
    editing.parsed = Note.parse(draft.text, draft.textColor ? Note.argb(draft.textColor) : '#eaeaea');
    editing.restyled = false;
    editor.hidden = $('format').hidden = false;
    Note.fill(editor, editing.parsed);
    Note.tidy(editor);
    editing.html = Note.collect(editor, editing.parsed.base);
    $('size').value = Math.round((editing.parsed.list.flatMap((p) => p.runs)[0] || { style: editing.parsed.base }).style.size);
    $('color').value = Note.hex(editing.parsed.base.color).slice(0, 7);
    $('background').value = draft.backgroundColor ? Note.hex(Note.argb(draft.backgroundColor)).slice(0, 7) : '#141719';
    $('width').value = draft.fixedSize[0] >= 0 ? Math.round(draft.fixedSize[0]) : '';
    $('compact').checked = draft.style !== 0;
    editor.focus({ preventScroll: true });
    document.execCommand('defaultParagraphSeparator', false, 'p');
    selectAllText();
    if (!editing.isNew) getSelection().collapseToEnd();
    refresh();
  }

  function placeEditor() {
    const { draft, parent, corner } = editing;
    const m = mul(mul([view.scale, 0, 0, view.scale, view.x, view.y], mul(parent, fromQt(draft.transform))), [1, 0, 0, 1, ...corner]);
    const [width, height] = draft.fixedSize;
    editor.style.transform = `matrix(${m.join(',')})`;
    editor.style.padding = draft.style === 0 ? '16px' : '4px';
    editor.style.borderRadius = `${9 / (Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1)}px`;
    editor.style.background = draft.backgroundColor ? Note.argb(draft.backgroundColor) : DARK;
    editor.style.opacity = draft.opacity;
    editor.classList.toggle('auto', width < 0);
    editor.style.width = width < 0 ? '' : `${width}px`;
    editor.style.minHeight = height < 0 ? '' : `${height}px`;
  }

  function finishEdit() {
    if (!editing) return;
    const { draft, isNew, corner, parsed, html, restyled } = editing;
    const text = Note.collect(editor, parsed.base), blank = !editor.textContent.trim();
    editing = null;
    editor.hidden = $('format').hidden = true;
    editor.replaceChildren();
    canvas.focus();
    if (blank) {
      if (!isNew && text !== html) { selection = new Set([draft.id]); remove(); } else refresh();
      return;
    }
    if (text === html && !restyled) { refresh(); return; }
    const next = { ...draft, text: text === html ? draft.text : text };
    let box = Note.layout(next);
    if (next.fixedSize[0] >= 0 && next.fixedSize[1] < box.needed) {
      next.fixedSize = [next.fixedSize[0], box.needed]; // はみ出した文字が隠れないようにする
      box = Note.layout(next);
    }
    next.transform = toQt(mul(fromQt(draft.transform), [1, 0, 0, 1, corner[0] + box.width / 2, corner[1] + box.height / 2]));
    selection = new Set([next.id]);
    commit(isNew ? [...items, next] : items.map((item) => (item.id === next.id ? next : item)));
  }

  // 書式は選択した文字に付ける。選択がなければノート全体に付ける。
  let range = null;
  document.addEventListener('selectionchange', () => {
    const s = getSelection();
    if (editing && s.rangeCount && editor.contains(s.anchorNode) && editor.contains(s.focusNode)) range = s.getRangeAt(0).cloneRange();
  });
  function selectAllText() {
    const all = document.createRange();
    all.selectNodeContents(editor);
    getSelection().removeAllRanges();
    getSelection().addRange(all);
  }
  function format(command, value) {
    if (!editing) return;
    const active = document.activeElement;
    editor.focus({ preventScroll: true });
    if (range && editor.contains(range.startContainer)) { getSelection().removeAllRanges(); getSelection().addRange(range); }
    const collapsed = getSelection().isCollapsed, caret = range;
    if (collapsed && !command.startsWith('justify')) selectAllText();
    if (command === 'size') {
      // execCommandは7段階しか選べないので、目印を付けてから置き換える
      document.execCommand('styleWithCSS', false, false);
      document.execCommand('fontSize', false, 7);
      for (const font of [...editor.querySelectorAll('font[size="7"]')]) {
        const span = document.createElement('span');
        span.style.fontSize = `${value}px`;
        if (font.color) span.style.color = font.color;
        span.append(...font.childNodes);
        for (const inner of span.querySelectorAll('[style]')) inner.style.fontSize = '';
        font.replaceWith(span);
      }
      Note.tidy(editor);
    } else {
      document.execCommand('styleWithCSS', false, true);
      document.execCommand(command, false, value);
    }
    if (collapsed && caret && editor.contains(caret.startContainer)) getSelection().collapse(caret.startContainer, caret.startOffset);
    if (active.closest('#format input')) active.focus();
    touch();
  }
  function insertText(text) { document.execCommand('insertText', false, text.replace(/\r\n?/g, '\n')); }
  function touch() { editing.touched = true; refresh(); }
  function restyle(props) { if (!editing) return; Object.assign(editing.draft, props); editing.restyled = true; touch(); }

  editor.addEventListener('input', touch);
  editor.addEventListener('paste', (e) => { e.preventDefault(); insertText(e.clipboardData.getData('text/plain')); });
  editor.addEventListener('dragover', (e) => e.stopPropagation());
  editor.addEventListener('click', (e) => { if (e.target.closest('a')) e.preventDefault(); });
  for (const button of document.querySelectorAll('#format button')) button.addEventListener('mousedown', (e) => e.preventDefault());
  for (const button of document.querySelectorAll('[data-format]')) button.addEventListener('click', () => format(button.dataset.format));
  $('size').addEventListener('change', () => { const n = Number($('size').value); if (n >= 4 && n <= 500) format('size', n); });
  $('color').addEventListener('change', () => format('foreColor', $('color').value));
  $('background').addEventListener('input', () => {
    // 元の不透明度を保つ
    const m = editing && /^#([0-9a-f]{2})[0-9a-f]{6}$/i.exec(editing.draft.backgroundColor);
    restyle({ backgroundColor: `#${m && m[1] !== '00' ? m[1] : 'ff'}${$('background').value.slice(1)}` });
  });
  $('noBackground').addEventListener('click', () => restyle({ backgroundColor: '' }));
  $('compact').addEventListener('change', () => restyle({ style: $('compact').checked ? 1 : 0 }));
  $('width').addEventListener('change', () => {
    const n = Number($('width').value);
    restyle({ fixedSize: n >= 20 ? [n, -1] : [-1, -1] }); // 高さは終えるときに文字に合わせる
  });
  $('done').addEventListener('click', finishEdit);

  $('language').addEventListener('mousedown', (e) => e.preventDefault()); // 編集中のノートからフォーカスを奪わない
  $('language').addEventListener('click', (e) => {
    const button = e.target.closest('[data-language]');
    if (button) { I18n.set(button.dataset.language); refresh(); }
  });

  addEventListener('beforeunload', (e) => { if (isDirty()) e.preventDefault(); });

  // ---------------------------------------------------------------- 画面の部品

  let hideTimer = 0;
  function say(text, time) {
    clearTimeout(hideTimer);
    $('message').firstElementChild.textContent = text;
    $('message').hidden = false;
    if (time) hideTimer = setTimeout(() => { $('message').hidden = true; }, time);
  }
  $('dismiss').addEventListener('click', () => { $('message').hidden = true; });

  const commands = {
    open, save: () => save(false), saveAs: () => save(true),
    undo: () => step(undoStack, redoStack), redo: () => step(redoStack, undoStack),
    fit: () => fit(union(selectedNodes().map((n) => n.worldBox)) || scene.box),
    help: () => $('help').showModal(),
    flipX: () => flip(-1, 1), flipY: () => flip(1, -1),
    front: () => restack(true), back: () => restack(false),
    duplicate, remove, lock: toggleLock, create, edit, crop, group, ungroup, gray: toggleGray,
    align: () => { $('align').hidden = !$('align').hidden; refresh(); },
    alignLeft: () => align(0, 0), alignCenter: () => align(0, 0.5), alignRight: () => align(0, 1),
    alignTop: () => align(1, 0), alignMiddle: () => align(1, 0.5), alignBottom: () => align(1, 1),
    spreadX: () => spread(0), spreadY: () => spread(1),
    sameHeight: () => sameSize(1), sameWidth: () => sameSize(0), pack: packSelection,
    paste,
    addImages: () => { imagesAt = menuAt; $('images').click(); },
    addNote: async () => {
      const at = menuAt;
      if (!doc) await working(t('Preparing…'), t('Could not get ready.'), () => Pur.init());
      addNote('', at || pasteAt());
    },
    selectAll: () => { selection = new Set(scene.roots.filter((n) => n.box).map((n) => n.item.id)); refresh(); },
    clear: () => { if (drag) cancelDrag(); else { selection = new Set(); entered = new Set(); refresh(); } },
  };
  const needsDoc = (name) => !['open', 'help', 'create', 'paste', 'addImages', 'addNote'].includes(name);
  const run = (name) => { if (!busy && (doc || !needsDoc(name)) && (!drag || name === 'clear')) { settle(); commands[name](); } };

  for (const button of document.querySelectorAll('[data-cmd]')) {
    button.addEventListener('click', () => { run(button.dataset.cmd); if (doc && !editing && !document.querySelector('dialog[open]')) canvas.focus(); });
  }

  // ---------------------------------------------------------------- 右クリックのメニュー
  //
  // 項目は index.html にある。押せるかどうかは refresh() が下のツールバーと一緒に決める。

  const menu = $('menu'), sub = $('menuSub');
  let menuAt = null;           // メニューから操作を実行している間だけ、メニューを出した位置が入る
  let menuPoint = null;

  /** 画面上の点を右クリックしたときの動作。指したものを選んでからメニューを出す。 */
  function menuFor(x, y) {
    if (busy || cropping || drag) return;
    if (doc) {
      const found = hit(x, y), id = found && pick(found);
      if (!found) { selection = new Set(); entered = new Set(); }
      else if (!selection.has(id)) selection = new Set([id]);
      refresh();
    }
    openMenu(x, y);
  }

  function openMenu(x, y) {
    const kind = selection.size ? 'items' : 'board';
    for (const button of menu.querySelectorAll('[data-for=items] > button')) {
      const tool = button === $('menuAlign') ? $('alignButton') : $('tools').querySelector(`[data-cmd=${button.dataset.cmd}]`);
      if (!tool) continue; // 貼り付けは、いつでも使える
      button.hidden = tool.hidden || (tool.disabled && (tool === $('alignButton') || tool.dataset.cmd === 'group'));
    }
    menu.querySelector('[data-cmd=gray]').setAttribute('aria-checked', $('gray').getAttribute('aria-pressed'));
    $('menuLock').textContent = $('lock').textContent;
    menu.querySelector('[data-cmd=selectAll]').disabled = !items.length;
    for (const part of menu.querySelectorAll('[data-for]')) {
      part.hidden = part.dataset.for !== kind || !part.querySelector(':scope > button:not([hidden])')
        || (!doc && Boolean(part.querySelector('[data-cmd=undo]')));
    }
    closeSub();
    menuPoint = [x, y];
    menu.hidden = false;
    menu.scrollTop = 0;
    place(menu, x, y);
    menu.focus();
  }
  function place(element, x, y) {
    element.style.left = `${Math.max(8, Math.min(x, innerWidth - element.offsetWidth - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(y, innerHeight - element.offsetHeight - 8))}px`;
  }
  function closeMenu() {
    if (menu.hidden) return;
    const focused = menu.contains(document.activeElement);
    menu.hidden = true;
    closeSub();
    if (focused) canvas.focus();
  }
  function openSub() {
    if (!sub.hidden) return;
    const r = $('menuAlign').getBoundingClientRect();
    sub.hidden = false;
    $('menuAlign').setAttribute('aria-expanded', 'true');
    // 右に入らなければ左に出す
    place(sub, r.right + sub.offsetWidth + 8 > innerWidth ? r.left - sub.offsetWidth : r.right, r.top - 5);
  }
  function closeSub() { sub.hidden = true; $('menuAlign').setAttribute('aria-expanded', 'false'); }

  // 項目の操作は [data-cmd] のclickで動く。その前に閉じて、位置を渡す
  menu.addEventListener('click', (e) => { if (e.target.closest('[data-cmd]')) { menuAt = menuPoint; closeMenu(); } }, true);
  menu.addEventListener('click', () => { menuAt = null; });
  $('menuAlign').addEventListener('click', openSub);
  menu.addEventListener('pointerover', (e) => {
    const button = e.target.closest('button');
    if (button === $('menuAlign')) openSub();
    else if (button && !sub.contains(button)) closeSub();
  });
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  menu.addEventListener('keydown', (e) => {
    const inSub = sub.contains(document.activeElement);
    const list = [...(inSub ? sub : menu).querySelectorAll('button:not(:disabled)')].filter((b) => b.offsetParent !== null && (inSub || !sub.contains(b)));
    const now = list.indexOf(document.activeElement);
    const go = (i) => { const b = list[(i + list.length) % list.length]; if (b) b.focus(); };
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.stopPropagation();
      if (document.activeElement === $('menuAlign')) { e.preventDefault(); openSub(); sub.querySelector('button:not(:disabled)').focus(); }
      return; // ほかの項目は、ボタンの標準の動作で実行される
    }
    if (e.key === 'ArrowDown') go(now + 1);
    else if (e.key === 'ArrowUp') go(now < 0 ? -1 : now - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'ArrowRight') { if (document.activeElement === $('menuAlign')) { openSub(); sub.querySelector('button:not(:disabled)').focus(); } }
    else if (e.key === 'ArrowLeft' || (e.key === 'Escape' && inSub)) { if (inSub) { $('menuAlign').focus(); closeSub(); } }
    else if (e.key === 'Escape' || e.key === 'Tab') closeMenu();
    else { closeMenu(); return; } // ショートカットは、閉じてからそのまま効かせる
    e.preventDefault();
    e.stopPropagation();
  });
  for (const type of ['pointerdown', 'wheel']) addEventListener(type, (e) => { if (!menu.contains(e.target)) closeMenu(); }, { capture: true, passive: true });
  addEventListener('blur', closeMenu);
  addEventListener('resize', closeMenu);

  /** キーボードから。選択したものの中央か、画面の中央に出す。 */
  function menuFromKey() {
    if (busy || cropping || drag) return;
    const box = union(selectedNodes().map((n) => n.worldBox));
    const [x, y] = box ? toScreen([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]) : [innerWidth / 2, innerHeight / 2];
    openMenu(x, y);
    const first = [...menu.querySelectorAll('button:not(:disabled)')].find((b) => b.offsetParent !== null);
    if (first) first.focus();
  }

  const KEYS = { c: 'crop', g: 'gray', n: 'addNote', enter: 'edit', f: 'fit', h: 'flipX', v: 'flipY', ']': 'front', '[': 'back', l: 'lock', '?': 'help', delete: 'remove', backspace: 'remove', escape: 'clear' };
  const CTRL_KEYS = { o: 'open', s: 'save', z: 'undo', y: 'redo', a: 'selectAll', d: 'duplicate', g: 'group' };
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || e.isComposing) return;
    const key = e.key.toLowerCase();
    if (editing) {
      if (key === 'escape' || (key === 'enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); finishEdit(); }
      if (key !== 's' || !(e.ctrlKey || e.metaKey)) return; // 保存以外は編集欄に任せる
    }
    if (key === 'contextmenu' || (key === 'f10' && e.shiftKey)) { e.preventDefault(); menuFromKey(); return; }
    if (key === 'enter' && document.activeElement.tagName === 'BUTTON') return;
    if (cropping && (key === 'escape' || key === 'enter')) { e.preventDefault(); if (key === 'enter') finishCrop(); else cancelCrop(); return; }
    if (document.activeElement.tagName === 'INPUT' && !(e.ctrlKey || e.metaKey) && key !== 'escape') return; // つまみの操作
    if (e.ctrlKey || e.metaKey) {
      let name = CTRL_KEYS[key];
      if (e.shiftKey && key === 's') name = 'saveAs';
      if (e.shiftKey && key === 'z') name = 'redo';
      if (e.shiftKey && key === 'g') name = 'ungroup';
      if (name) { e.preventDefault(); if (!e.repeat || name === 'undo' || name === 'redo') run(name); }
      return;
    }
    if (e.altKey) return;
    if (e.key === ' ' && document.activeElement.tagName !== 'BUTTON') { e.preventDefault(); spaceDown = true; canvas.style.cursor = 'grab'; return; }
    if (ARROWS[e.key] && doc && !drag && !busy && !cropping) {
      e.preventDefault();
      const n = e.shiftKey ? 10 : 1;
      nudge(ARROWS[e.key][0] * n, ARROWS[e.key][1] * n);
    } else if (KEYS[key] && !e.repeat) { e.preventDefault(); run(KEYS[key]); }
  });
  addEventListener('keyup', (e) => { if (e.key === ' ') { spaceDown = false; canvas.style.cursor = ''; } });
  addEventListener('blur', () => { spaceDown = false; });
  addEventListener('resize', draw);

  function refresh() {
    $('empty').hidden = Boolean(doc);
    $('file').textContent = doc ? (isDirty() ? '● ' : '') + fileName : '';
    $('file').title = doc && isDirty() ? t('You have unsaved changes') : '';
    document.title = doc ? `${isDirty() ? '● ' : ''}${fileName}` : 'RefNook';
    $('zoom').textContent = `${view.scale < 0.01 ? (view.scale * 100).toFixed(1) : Math.round(view.scale * 100)}%`;
    const set = (name, disabled) => { for (const b of document.querySelectorAll(`[data-cmd=${name}]`)) b.disabled = disabled; };
    for (const name of ['save', 'saveAs', 'fit']) set(name, !doc);
    set('undo', !undoStack.length);
    set('redo', !redoStack.length);
    if (editing) placeEditor();
    $('crop').hidden = !cropping;
    $('tools').hidden = Boolean(editing) || Boolean(cropping) || !selection.size || Boolean(drag && drag.moved);
    if (selection.size) {
      const nodes = editableNodes(), editable = nodes.length > 0, images = selectedImages();
      $('cropButton').hidden = !(selection.size === 1 && editable && nodes[0].item.type === 'image');
      $('gray').hidden = !images.length;
      $('gray').setAttribute('aria-pressed', String(images.length > 0 && images.every((i) => i.flags & 2)));
      $('ungroup').hidden = !nodes.some((n) => n.item.type === 'group');
      $('opacity').disabled = !editable;
      if (editable && !opacityBefore) $('opacity').value = Math.round(nodes[0].item.opacity * 100);
      $('alignButton').setAttribute('aria-expanded', String(!$('align').hidden));
      for (const name of ['group', 'align', 'alignLeft', 'alignCenter', 'alignRight', 'alignTop', 'alignMiddle', 'alignBottom', 'sameHeight', 'sameWidth', 'pack']) set(name, nodes.length < 2);
      if (nodes.length < 2) { $('align').hidden = true; $('alignButton').setAttribute('aria-expanded', 'false'); }
      for (const name of ['spreadX', 'spreadY']) set(name, nodes.length < 3);
      $('count').textContent = t('{0} selected', selection.size);
      const only = selection.size === 1 && scene.nodes.get([...selection][0]).item;
      $('edit').hidden = !(only && only.type === 'note' && !only.locked);
      $('lock').textContent = [...selection].every((id) => scene.nodes.get(id).item.locked) ? t('Unlock') : t('Lock');
      for (const name of ['flipX', 'flipY', 'front', 'back', 'duplicate', 'remove']) set(name, !editable);
    }
    draw();
  }

  refresh();

  // ---------------------------------------------------------------- オフライン対応(sw.js)
  //
  // http: では登録しない。手元のサーバーで開発や検証をするとき、控えの古いファイルが出るのを防ぐため。

  if (location.protocol === 'https:' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data === 'updated' && $('message').hidden) say(t('RefNook has been updated. The new version will be used the next time you open it.'), 8000);
    });
    addEventListener('load', () => {
      const { controller } = navigator.serviceWorker; // 初めて開いたときはない
      if (controller) controller.postMessage('refresh');
      navigator.serviceWorker.register('sw.js').catch((e) => console.warn('オフライン対応:', e));
    });
  }
})();
