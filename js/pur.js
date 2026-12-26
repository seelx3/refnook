/*
 * PureRef 2.x (.pur) の読み書き。画面には依存しない。
 * 先に vendor/sql-wasm-inline.js(グローバル initSqlJs)を読み込んでおくこと。
 *
 *   await Pur.init();
 *   const doc   = Pur.read(uint8Array);      // 失敗時は PurError
 *   const bytes = Pur.write(doc);            // Uint8Array
 *   const diffs = Pur.check(bytes, doc);     // 空配列なら、書いた内容が doc と一致
 *
 * doc = {
 *   formatVersion, appVersion, checksum, checksumValid,
 *   thumbnail: Uint8Array|null,
 *   warnings: string[],
 *   metadata: { sceneRect:[x,y,w,h]|null, viewTransform:[9]|null, scrollX, scrollY,
 *               lastSavePath, lastLoadPath },
 *   images: Map(id -> { id, sourceType, origin, source, format, checksum, data, width, height }),
 *   items: [ { id, parent, type, name, transform:[9], order, z, opacity, locked, comment, ...種類別 } ]
 * }
 * 種類別の項目:
 *   image:   image(画像id), imageTransform:[9], bounds:Path, playbackSpeed, playbackState,
 *            playbackFrame, flags
 *   note:    text(HTML), textColor, fixedSize:[w,h], backgroundColor, style
 *   group:   backgroundColor, lockMode
 *   drawing: strokes: [ { spec, color:[a,r,g,b](各0..65535), pad, width, path:Path,
 *                         point:[x,y], style } ]
 *   unknown: なし(種類別のテーブルに行がないアイテム)
 * Path = { elements: [[type,x,y], ...], start, fillRule }
 *
 * 描画の重なりは z だけで決まり、大きいほど手前(子は必ず親の手前)。order は同じ親の中での
 * 一覧の並び順で、重なりには影響しない。どちらも大小だけに意味があり、
 * write() が 1..n に振り直す(PureRef 自身も保存時に同じことをする)。
 */
(function (root) {
  'use strict';

  // i18n.js があれば表示中の言語、なければ英語で知らせる
  const t = root.I18n ? root.I18n.t : (text, ...values) => text.replace(/\{(\d)\}/g, (_, i) => values[i]);

  const APPLICATION_ID = 940753918;
  const USER_VERSION = 200101;
  const DEFAULT_APP_VERSION = '2.1.3';
  const NULL_LENGTH = 0xffffffff;
  const T_RECTF = 20, T_SIZEF = 22, T_TRANSFORM = 80, T_USER = 1024;
  const N_RATIONAL = 'BigRational';
  const N_PATH = 'QPainterPath';
  const N_STROKES = 'QList<GraphicsDrawItem::Stroke>';

  // 列が1つでも欠けると PureRef は読み込みを拒否する。
  const TABLES = {
    images: { id: 'INTEGER PRIMARY KEY', source_type: 'INTEGER', origin: 'TEXT', source: 'TEXT',
      format: 'TEXT', checksum: 'TEXT', data: 'BLOB', width: 'INTEGER', height: 'INTEGER' },
    metadata: { id: 'INTEGER PRIMARY KEY', scene_rect: 'TEXT', application_version: 'TEXT',
      view_transform: 'TEXT', thumbnail: 'BLOB', horizontal_scroll: 'INTEGER',
      vertical_scroll: 'INTEGER', last_save_path: 'TEXT', last_load_path: 'TEXT',
      last_load_checksum: 'TEXT', saved: 'INTEGER' },
    items: { parent: 'INTEGER', id: 'INTEGER PRIMARY KEY', name: 'TEXT', transform: 'BLOB',
      sort_order: 'BLOB', z: 'REAL', opacity: 'REAL', locked: 'INTEGER', comment: 'INTEGER' },
    items_images: { image: 'INTEGER', playback_speed: 'REAL', id: 'INTEGER PRIMARY KEY',
      playback_state: 'INTEGER', image_transform: 'BLOB', image_bounds: 'BLOB',
      playback_frame: 'INTEGER', flags: 'INTEGER' },
    items_drawings: { id: 'INTEGER PRIMARY KEY', strokes: 'BLOB' },
    items_notes: { text_color: 'TEXT', id: 'INTEGER PRIMARY KEY', fixed_size: 'TEXT',
      background_color: 'TEXT', text: 'TEXT', style: 'INTEGER' },
    items_groups: { id: 'INTEGER PRIMARY KEY', background_color: 'TEXT', lock_mode: 'INTEGER' },
  };

  class PurError extends Error {
    /** code: 'corrupt' | 'legacy-1x' | 'too-new' | 'unsupported' | 'invalid-doc' */
    constructor(code, message) {
      super(message);
      this.name = 'PurError';
      this.code = code;
    }
  }
  const corrupt = (message) => new PurError('corrupt', message);

  // ---------------------------------------------------------------- MD5

  const MD5_K = new Int32Array(64);
  for (let i = 0; i < 64; i++) MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const MD5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];

  function md5(bytes) {
    const state = new Int32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]);
    const words = new Int32Array(16);

    const blocks = (data, end) => {
      let [a0, b0, c0, d0] = state;
      for (let p = 0; p < end; p += 64) {
        for (let i = 0, q = p; i < 16; i++, q += 4) {
          words[i] = data[q] | (data[q + 1] << 8) | (data[q + 2] << 16) | (data[q + 3] << 24);
        }
        let a = a0, b = b0, c = c0, d = d0;
        for (let i = 0; i < 64; i++) {
          let f, g;
          if (i < 16) { f = (b & c) | (~b & d); g = i; }
          else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) & 15; }
          else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) & 15; }
          else { f = c ^ (b | ~d); g = (7 * i) & 15; }
          const sum = (a + f + MD5_K[i] + words[g]) | 0;
          const s = MD5_S[((i >> 4) << 2) | (i & 3)];
          a = d; d = c; c = b;
          b = (b + ((sum << s) | (sum >>> (32 - s)))) | 0;
        }
        a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
      }
      state[0] = a0; state[1] = b0; state[2] = c0; state[3] = d0;
    };

    const whole = bytes.length - (bytes.length % 64);
    blocks(bytes, whole);
    const rest = bytes.length - whole;
    const last = new Uint8Array(rest < 56 ? 64 : 128);
    last.set(bytes.subarray(whole));
    last[rest] = 0x80;
    const view = new DataView(last.buffer);
    view.setUint32(last.length - 8, (bytes.length * 8) >>> 0, true);
    view.setUint32(last.length - 4, Math.floor(bytes.length / 0x20000000), true);
    blocks(last, last.length);

    const out = new DataView(new ArrayBuffer(16));
    for (let i = 0; i < 4; i++) out.setInt32(i * 4, state[i], true);
    let hex = '';
    for (let i = 0; i < 16; i++) hex += out.getUint8(i).toString(16).padStart(2, '0');
    return hex;
  }

  // ---------------------------------------------------------------- ビッグエンディアンの読み書き

  class Reader {
    constructor(bytes) {
      this.bytes = bytes;
      this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      this.pos = 0;
    }
    skip(n) {
      const at = this.pos;
      if (n > this.bytes.length - at) throw corrupt(t('The data ends unexpectedly'));
      this.pos = at + n;
      return at;
    }
    take(n) { const at = this.skip(n); return this.bytes.subarray(at, at + n); }
    u8() { return this.view.getUint8(this.skip(1)); }
    i8() { return this.view.getInt8(this.skip(1)); }
    u16() { return this.view.getUint16(this.skip(2)); }
    u32() { return this.view.getUint32(this.skip(4)); }
    i32() { return this.view.getInt32(this.skip(4)); }
    f64() { return this.view.getFloat64(this.skip(8)); }
    u64() {
      const value = this.view.getBigUint64(this.skip(8));
      if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw corrupt(t('A length value is too large'));
      return Number(value);
    }
    doubles(n) { return Array.from({ length: n }, () => this.f64()); }
    qbytes() { const n = this.u32(); return n === NULL_LENGTH ? null : this.take(n); }
    qstring() {
      const raw = this.qbytes();
      if (raw === null) return null;
      if (raw.length % 2) throw corrupt(t('A string has an invalid length'));
      let text = '';
      for (let i = 0; i < raw.length; i += 2) text += String.fromCharCode((raw[i] << 8) | raw[i + 1]);
      return text;
    }
    end() { if (this.pos !== this.bytes.length) throw corrupt(t('There is unexpected extra data')); }
  }

  class Writer {
    constructor() { this.buffer = new Uint8Array(256); this.view = new DataView(this.buffer.buffer); this.pos = 0; }
    grow(n) {
      const at = this.pos;
      this.pos += n;
      if (this.pos > this.buffer.length) {
        const bigger = new Uint8Array(Math.max(this.pos, this.buffer.length * 2));
        bigger.set(this.buffer);
        this.buffer = bigger;
        this.view = new DataView(bigger.buffer);
      }
      return at;
    }
    u8(v) { const at = this.grow(1); this.view.setUint8(at, v); return this; }
    u16(v) { const at = this.grow(2); this.view.setUint16(at, v); return this; }
    u32(v) { const at = this.grow(4); this.view.setUint32(at, v); return this; }
    f64(v) { const at = this.grow(8); this.view.setFloat64(at, v); return this; }
    u64(v) { const at = this.grow(8); this.view.setBigUint64(at, BigInt(v)); return this; }
    raw(bytes) { const at = this.grow(bytes.length); this.buffer.set(bytes, at); return this; }
    doubles(list) { for (const v of list) this.f64(v); return this; }
    qbytes(bytes) { return bytes ? this.u32(bytes.length).raw(bytes) : this.u32(0); }
    qstring(text) {
      if (text === null) return this.u32(NULL_LENGTH);
      this.u32(text.length * 2);
      for (let i = 0; i < text.length; i++) this.u16(text.charCodeAt(i));
      return this;
    }
    done() { return this.buffer.slice(0, this.pos); }
  }

  // ---------------------------------------------------------------- 外側の入れ物

  function parseHeader(file) {
    const r = new Reader(file);
    let formatVersion;
    try { formatVersion = r.qstring(); } catch (e) { formatVersion = null; }
    const m = /^(\d+)\.(\d+)/.exec(formatVersion || '');
    if (!m) throw corrupt(t('This is not a PureRef file, or it is damaged'));
    const major = Number(m[1]);
    if (major < 2) throw new PurError('legacy-1x', t('This is a PureRef 1.x file, which is not supported'));
    if (major > 2) throw new PurError('too-new', t('This file uses a newer format that is not supported (format version {0})', formatVersion));
    r.u32();
    const size = r.u64();
    const appVersion = r.qstring();
    const checksum = r.qstring();
    const tailStart = r.pos;
    const thumbnail = m[2] === '0' ? null : r.qbytes();
    return { formatVersion, size, appVersion, checksum, tailStart, thumbnail, headerSize: r.pos };
  }

  function unwrap(file) {
    const header = parseHeader(file);
    const { size, headerSize } = header;
    if (size < headerSize || size + headerSize !== file.length) {
      throw corrupt(t('The file length does not match its header'));
    }
    const database = new Uint8Array(size);
    database.set(file.subarray(size), 0);
    database.set(file.subarray(headerSize, size), headerSize);
    header.checksumValid = md5(file.subarray(header.tailStart)) === header.checksum;
    return { header, database };
  }

  function wrap(database, appVersion, thumbnail) {
    const head = new Writer().qstring('2.1').u32(0).u64(database.length).qstring(appVersion).done();
    const thumb = new Writer().qbytes(thumbnail).done();
    const checksumSize = 4 + 64;
    const tailStart = head.length + checksumSize;
    const headerSize = tailStart + thumb.length;
    if (headerSize > database.length) throw new PurError('invalid-doc', t('The thumbnail is too large'));
    const file = new Uint8Array(headerSize + database.length);
    file.set(head, 0);
    file.set(thumb, tailStart);
    file.set(database.subarray(headerSize), headerSize);
    file.set(database.subarray(0, headerSize), database.length);
    file.set(new Writer().qstring(md5(file.subarray(tailStart))).done(), head.length);
    return file;
  }

  // ---------------------------------------------------------------- QVariant

  function openVariant(bytes, typeId, typeName) {
    const r = new Reader(bytes);
    const id = r.u32();
    const isNull = r.u8();
    let name = null;
    if (id === T_USER) {
      name = '';
      for (const c of r.qbytes() || []) if (c) name += String.fromCharCode(c);
    }
    if (id !== typeId || name !== (typeName || null)) {
      throw corrupt(t('A value has an unexpected type ({0})', `${id}${name ? ' ' + name : ''}`));
    }
    return isNull ? null : r;
  }

  function startVariant(typeId, typeName) {
    const w = new Writer().u32(typeId).u8(0);
    if (typeName) {
      w.u32(typeName.length + 1);
      for (let i = 0; i < typeName.length; i++) w.u8(typeName.charCodeAt(i));
      w.u8(0);
    }
    return w;
  }

  const doublesCodec = (typeId, count) => ({
    decode(bytes) {
      const r = openVariant(bytes, typeId);
      if (!r) return null;
      const value = r.doubles(count);
      r.end();
      return value;
    },
    encode(value) {
      if (value.length !== count) throw new PurError('invalid-doc', t('{0} numbers are required', count));
      return startVariant(typeId).doubles(value).done();
    },
  });

  function readPath(r) {
    const count = r.u32();
    if (count * 20 > r.bytes.length - r.pos) throw corrupt(t('A path has an invalid number of points'));
    const elements = [];
    for (let i = 0; i < count; i++) elements.push([r.i32(), r.f64(), r.f64()]);
    return count ? { elements, start: r.i32(), fillRule: r.i32() } : { elements, start: 0, fillRule: 0 };
  }

  function writePath(w, path) {
    w.u32(path.elements.length);
    for (const [type, x, y] of path.elements) w.u32(type).f64(x).f64(y);
    if (path.elements.length) w.u32(path.start).u32(path.fillRule);
    return w;
  }

  const pathCodec = {
    decode(bytes) {
      const r = openVariant(bytes, T_USER, N_PATH);
      if (!r) return null;
      const path = readPath(r);
      r.end();
      return path;
    },
    encode: (path) => writePath(startVariant(T_USER, N_PATH), path).done(),
  };

  const strokesCodec = {
    decode(bytes) {
      const r = openVariant(bytes, T_USER, N_STROKES);
      if (!r) return [];
      const count = r.u32();
      const strokes = [];
      for (let i = 0; i < count; i++) {
        // 先頭が99以下なら版番号のない旧形式で、そのバイトは色の先頭にあたる。
        const first = r.i8();
        const versioned = first > 99;
        const spec = versioned ? r.i8() : first;
        const color = [r.u16(), r.u16(), r.u16(), r.u16()];
        const pad = r.u16();
        const width = r.f64();
        const path = readPath(r);
        const point = r.doubles(2);
        strokes.push({ spec, color, pad, width, path, point, style: versioned ? r.i32() : 0 });
      }
      r.end();
      return strokes;
    },
    encode(strokes) {
      const w = startVariant(T_USER, N_STROKES).u32(strokes.length);
      for (const s of strokes) {
        w.u8(100).u8(s.spec);
        for (const c of s.color) w.u16(c);
        w.u16(s.pad).f64(s.width);
        writePath(w, s.path).doubles(s.point).u32(s.style);
      }
      return w.done();
    },
  };

  const rationalCodec = {
    /** [分子, 分母](BigInt) */
    decode(bytes) {
      const r = openVariant(bytes, T_USER, N_RATIONAL);
      if (!r) return null;
      const integer = () => {
        const sign = r.i32();
        const blocks = r.u64();
        if (blocks * 4 > r.bytes.length - r.pos) throw corrupt(t('A sort order value is invalid'));
        let value = 0n;
        for (let i = 0; i < blocks; i++) value |= BigInt(r.u32()) << BigInt(32 * i);
        return sign < 0 ? -value : value;
      };
      const value = [integer(), integer()];
      r.end();
      if (value[1] <= 0n) throw corrupt(t('A sort order denominator is invalid'));
      return value;
    },
    /** 1以上の整数だけを書く */
    encode: (n) => startVariant(T_USER, N_RATIONAL)
      .u32(1).u64(1).u32(n).u32(1).u64(1).u32(1).done(),
  };

  function compareRational(a, b) {
    if (!a || !b) return (a ? 1 : 0) - (b ? 1 : 0);
    const left = a[0] * b[1], right = b[0] * a[1];
    return left < right ? -1 : left > right ? 1 : 0;
  }

  const transformCodec = doublesCodec(T_TRANSFORM, 9);
  const rectCodec = doublesCodec(T_RECTF, 4);
  const sizeCodec = doublesCodec(T_SIZEF, 2);

  // ---------------------------------------------------------------- SQLite
  //
  // TEXTの値はNULを含みうる。sql.jsの文字列の受け渡しに頼らず、
  // 必ずUTF-8のバイト列(BLOB)として出し入れする。

  let SQL = null;
  const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });
  const toUtf8 = new TextEncoder();

  async function init(config) {
    if (!SQL) {
      if (typeof root.initSqlJs !== 'function') throw new Error(t('sql.js is not loaded'));
      SQL = await root.initSqlJs(config);
    }
  }

  function requireSql() {
    if (!SQL) throw new Error(t('Call await Pur.init() first'));
    return SQL;
  }

  function query(db, sql) {
    const statement = db.prepare(sql);
    const rows = [];
    try { while (statement.step()) rows.push(statement.get()); } finally { statement.free(); }
    return rows;
  }

  /** 1行 = { 列名: null | number | string | Uint8Array }。無い列は undefined のまま。 */
  function readTable(db, table, warnings) {
    const present = query(db, `PRAGMA table_info(${table})`).map((row) => row[1]);
    const wanted = Object.keys(TABLES[table]);
    for (const name of present) {
      if (!wanted.includes(name)) warnings.push(t('Unknown column {0} will be lost when you save', `${table}.${name}`));
    }
    const columns = wanted.filter((name) => present.includes(name));
    if (!columns.includes('id')) throw corrupt(t('Table {0} is missing or damaged', table));
    const missing = wanted.filter((name) => !present.includes(name));
    if (missing.length) warnings.push(t('Table {0} is missing columns: {1}', table, missing.join(', ')));
    const select = columns.map((c) =>
      `typeof(${c}), CASE typeof(${c}) WHEN 'text' THEN CAST(${c} AS BLOB) ELSE ${c} END`);
    return query(db, `SELECT ${select.join(', ')} FROM ${table} ORDER BY id`).map((cells) => {
      const row = {};
      columns.forEach((name, i) => {
        const value = cells[i * 2 + 1];
        row[name] = cells[i * 2] === 'text' ? utf8.decode(value || new Uint8Array(0)) : value;
      });
      return row;
    });
  }

  function insertRows(db, table, rows) {
    const columns = Object.keys(TABLES[table]);
    // 文字列はBLOBで渡してTEXTに戻す。どの列が文字列かは行ごとに変わりうる。
    const statements = new Map();
    try {
      for (const row of rows) {
        const marks = columns.map((c) => (typeof row[c] === 'string' ? 'CAST(? AS TEXT)' : '?')).join(',');
        if (!statements.has(marks)) {
          statements.set(marks, db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${marks})`));
        }
        statements.get(marks).run(columns.map((c) => {
          const value = row[c];
          if (value === undefined) throw new Error(t('{0} has no value', `${table}.${c}`));
          return typeof value === 'string' ? toUtf8.encode(value) : value;
        }));
      }
    } finally {
      for (const statement of statements.values()) statement.free();
    }
  }

  /** バイト列を、1バイト=1文字(U+0000..U+00FF)の文字列にする */
  function latin1(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    return text;
  }

  function fromLatin1(value) {
    if (value instanceof Uint8Array) return value;
    if (typeof value !== 'string') throw corrupt(t('A value is not binary data'));
    const bytes = new Uint8Array(value.length);
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      if (c > 255) throw corrupt(t('A value is not binary data'));
      bytes[i] = c;
    }
    return bytes;
  }

  function decodeCell(codec, value, where) {
    if (value === null || value === undefined) return null;
    try {
      return codec.decode(fromLatin1(value));
    } catch (e) {
      throw e instanceof PurError ? new PurError(e.code, `${where}: ${e.message}`) : e;
    }
  }

  const encodeCell = (codec, value) => (value === null ? null : latin1(codec.encode(value)));

  // ---------------------------------------------------------------- 読み込み

  const IDENTITY = Object.freeze([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const orElse = (value, fallback) => (value === null || value === undefined ? fallback : value);

  function read(input) {
    const Sql = requireSql();
    const { header, database } = unwrap(input instanceof Uint8Array ? input : new Uint8Array(input));
    let db = null;
    try {
      db = new Sql.Database(database);
      return readDatabase(db, header);
    } catch (e) {
      if (e instanceof PurError) throw e;
      throw corrupt(t('Cannot read the database: {0}', e.message));
    } finally {
      if (db) db.close();
    }
  }

  function readDatabase(db, header) {
    const warnings = [];
    if (!header.checksumValid) warnings.push(t('The checksum does not match. The file may be damaged'));
    const version = query(db, 'PRAGMA user_version')[0][0];
    if (version > USER_VERSION) {
      throw new PurError('too-new', t('This file was made by a newer PureRef (data version {0})', version));
    }
    for (const [name] of query(db, "SELECT name FROM sqlite_master WHERE type = 'table'")) {
      if (!TABLES[name] && !name.startsWith('sqlite_')) warnings.push(t('Unknown table {0} will be lost when you save', name));
    }
    const tables = {};
    for (const name of Object.keys(TABLES)) tables[name] = readTable(db, name, warnings);

    const images = new Map();
    for (const row of tables.images) {
      images.set(row.id, {
        id: row.id, sourceType: orElse(row.source_type, row.data ? 1 : 2),
        origin: orElse(row.origin, null), source: orElse(row.source, null),
        format: orElse(row.format, null), checksum: orElse(row.checksum, null),
        data: orElse(row.data, null), width: orElse(row.width, 0), height: orElse(row.height, 0),
      });
    }

    const byId = (rows) => new Map(rows.map((row) => [row.id, row]));
    const imageRows = byId(tables.items_images);
    const noteRows = byId(tables.items_notes);
    const groupRows = byId(tables.items_groups);
    const drawingRows = byId(tables.items_drawings);

    const items = tables.items.map((row) => {
      const item = {
        id: row.id, parent: orElse(row.parent, -1), type: 'unknown', name: orElse(row.name, null),
        transform: decodeCell(transformCodec, row.transform, t('Item {0}, position', row.id)) || IDENTITY.slice(),
        order: decodeCell(rationalCodec, row.sort_order, t('Item {0}, sort order', row.id)),
        z: orElse(row.z, 0), opacity: orElse(row.opacity, 1), locked: orElse(row.locked, 0),
        // 列の宣言がINTEGERなので、数字だけのコメントは数値で入っている。
        comment: orElse(row.comment, null) === null ? null : String(row.comment),
      };
      let sub;
      if ((sub = imageRows.get(row.id))) {
        const image = images.get(sub.image);
        if (!image) warnings.push(t('Item {0}: image data {1} is missing', row.id, sub.image));
        const w = image ? image.width : 0, h = image ? image.height : 0;
        Object.assign(item, {
          type: 'image', image: orElse(sub.image, null),
          imageTransform: decodeCell(transformCodec, sub.image_transform, t('Item {0}, image position', row.id)) || centered(w, h),
          bounds: decodeCell(pathCodec, sub.image_bounds, t('Item {0}, crop', row.id)) || rectPath(-w / 2, -h / 2, w, h),
          playbackSpeed: orElse(sub.playback_speed, 1), playbackState: orElse(sub.playback_state, 0),
          playbackFrame: orElse(sub.playback_frame, 0), flags: orElse(sub.flags, 1),
        });
      } else if ((sub = noteRows.get(row.id))) {
        Object.assign(item, {
          type: 'note', text: orElse(sub.text, ''), textColor: orElse(sub.text_color, null),
          fixedSize: decodeCell(sizeCodec, sub.fixed_size, t('Item {0}, size', row.id)) || [-1, -1],
          backgroundColor: orElse(sub.background_color, ''), style: orElse(sub.style, 0),
        });
      } else if ((sub = groupRows.get(row.id))) {
        Object.assign(item, {
          type: 'group', backgroundColor: orElse(sub.background_color, null), lockMode: orElse(sub.lock_mode, 1),
        });
      } else if ((sub = drawingRows.get(row.id))) {
        Object.assign(item, {
          type: 'drawing', strokes: decodeCell(strokesCodec, sub.strokes, t('Item {0}, strokes', row.id)) || [],
        });
      } else {
        warnings.push(t('Item {0}: unknown type', row.id));
      }
      return item;
    });

    repairParents(items, warnings);
    // 並び順は任意の有理数なので、同じ親の中での順位(1..n)に直して持つ。
    for (const siblings of groupByParent(items).values()) {
      siblings.sort((a, b) => compareRational(a.order, b.order) || a.id - b.id);
      siblings.forEach((item, i) => { item.order = i + 1; });
    }
    items.sort((a, b) => a.z - b.z || a.id - b.id);

    const meta = tables.metadata[0] || {};
    return {
      formatVersion: header.formatVersion, appVersion: header.appVersion || DEFAULT_APP_VERSION,
      checksum: header.checksum, checksumValid: header.checksumValid,
      thumbnail: header.thumbnail && header.thumbnail.length ? header.thumbnail.slice() : null,
      warnings,
      metadata: {
        sceneRect: decodeCell(rectCodec, meta.scene_rect, t('Scene area')),
        viewTransform: decodeCell(transformCodec, meta.view_transform, t('View position')),
        scrollX: orElse(meta.horizontal_scroll, null), scrollY: orElse(meta.vertical_scroll, null),
        lastSavePath: orElse(meta.last_save_path, null), lastLoadPath: orElse(meta.last_load_path, null),
      },
      images, items,
    };
  }

  function groupByParent(items) {
    const groups = new Map();
    for (const item of items) {
      if (!groups.has(item.parent)) groups.set(item.parent, []);
      groups.get(item.parent).push(item);
    }
    return groups;
  }

  /** 親が存在しない、または親子関係が循環しているアイテムを返す */
  function badParents(items) {
    const parents = new Map(items.map((item) => [item.id, item.parent]));
    const good = new Set([-1]);
    const bad = [];
    for (const item of items) {
      const trail = new Set();
      let id = item.id;
      while (!good.has(id) && parents.has(id) && !trail.has(id)) { trail.add(id); id = parents.get(id); }
      if (good.has(id)) trail.forEach((t) => good.add(t));
      else if (!parents.has(id) ? item.parent === id : id === item.id) bad.push(item);
    }
    return bad;
  }

  function repairParents(items, warnings) {
    for (let bad = badParents(items); bad.length; bad = badParents(items)) {
      warnings.push(t('Item {0}: its parent was invalid, so it was moved to the top level', bad[0].id));
      bad[0].parent = -1;
    }
  }

  // ---------------------------------------------------------------- 書き出し

  /**
   * options.thumbnail: 新しいサムネイル(JPEG/PNG)。省略すると doc.thumbnail を使う。
   * どのアイテムからも参照されない画像は書かない。
   */
  function write(doc, options) {
    const Sql = requireSql();
    const thumbnail = options && options.thumbnail !== undefined ? options.thumbnail : doc.thumbnail;
    const appVersion = doc.appVersion || DEFAULT_APP_VERSION;
    const rows = documentRows(doc);
    const m = doc.metadata;
    rows.metadata = [{
      id: 0, scene_rect: encodeCell(rectCodec, m.sceneRect), application_version: appVersion,
      view_transform: encodeCell(transformCodec, m.viewTransform || IDENTITY),
      thumbnail: thumbnail || new Uint8Array(0),
      horizontal_scroll: orElse(m.scrollX, 0), vertical_scroll: orElse(m.scrollY, 0),
      last_save_path: m.lastSavePath, last_load_path: m.lastLoadPath,
      last_load_checksum: orElse(doc.checksum, null), saved: 1,
    }];

    const db = new Sql.Database();
    try {
      // page_size と auto_vacuum は最初のテーブルを作る前でないと効かない。
      db.run(`PRAGMA page_size = 4096; PRAGMA auto_vacuum = FULL; PRAGMA encoding = 'UTF-8';
        PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${USER_VERSION}; BEGIN;`);
      for (const [table, columns] of Object.entries(TABLES)) {
        db.run(`CREATE TABLE ${table} (${Object.entries(columns).map((c) => c.join(' ')).join(',')})`);
        insertRows(db, table, rows[table]);
      }
      db.run('COMMIT');
      return wrap(db.export(), appVersion, thumbnail);
    } finally {
      db.close();
    }
  }

  function documentRows(doc) {
    const { items, images } = doc;
    const invalid = (message) => new PurError('invalid-doc', message);
    if (new Set(items.map((item) => item.id)).size !== items.length) throw invalid(t('Some items have the same id'));
    const bad = badParents(items);
    if (bad.length) throw invalid(t('Item {0} has an invalid parent', bad[0].id));

    const z = new Map([...items].sort((a, b) => a.z - b.z || a.id - b.id).map((item, i) => [item.id, i + 1]));
    const order = new Map();
    for (const siblings of groupByParent(items).values()) {
      siblings.sort((a, b) => a.order - b.order || a.id - b.id);
      siblings.forEach((item, i) => order.set(item.id, i + 1));
    }

    const rows = { images: [], items: [], items_images: [], items_notes: [], items_groups: [], items_drawings: [] };
    const used = new Set();
    for (const item of [...items].sort((a, b) => a.id - b.id)) {
      const { id } = item;
      if (!item.transform.every(Number.isFinite)) throw invalid(t('The position of item {0} is not a number', id));
      rows.items.push({
        parent: item.parent, id, name: item.name, transform: encodeCell(transformCodec, item.transform),
        sort_order: latin1(rationalCodec.encode(order.get(id))), z: z.get(id), opacity: item.opacity,
        locked: item.locked, comment: item.comment,
      });
      if (item.type === 'image') {
        used.add(item.image);
        rows.items_images.push({
          image: item.image, playback_speed: item.playbackSpeed, id, playback_state: item.playbackState,
          image_transform: encodeCell(transformCodec, item.imageTransform),
          image_bounds: encodeCell(pathCodec, item.bounds), playback_frame: item.playbackFrame, flags: item.flags,
        });
      } else if (item.type === 'note') {
        rows.items_notes.push({
          text_color: item.textColor, id, fixed_size: encodeCell(sizeCodec, item.fixedSize),
          background_color: item.backgroundColor, text: item.text, style: item.style,
        });
      } else if (item.type === 'group') {
        rows.items_groups.push({ id, background_color: item.backgroundColor, lock_mode: item.lockMode });
      } else if (item.type === 'drawing') {
        rows.items_drawings.push({ id, strokes: encodeCell(strokesCodec, item.strokes) });
      } else if (item.type !== 'unknown') {
        throw invalid(t('Item {0} has an invalid type: {1}', id, item.type));
      }
    }
    for (const image of images.values()) {
      if (!used.has(image.id)) continue;
      rows.images.push({
        id: image.id, source_type: image.sourceType, origin: image.origin, source: image.source,
        format: image.format, checksum: image.checksum, data: image.data, width: image.width, height: image.height,
      });
    }
    return rows;
  }

  // ---------------------------------------------------------------- 書き出し結果の照合

  /** 書き出したバイト列を読み直し、doc との違いを文章の配列で返す。空なら一致。 */
  function check(bytes, doc) {
    const problems = [];
    let again;
    try {
      again = read(bytes);
      const db = new SQL.Database(unwrap(bytes).database);
      try {
        const result = query(db, 'PRAGMA integrity_check').map((row) => row[0]).join(' / ');
        if (result !== 'ok') problems.push(t('Database check: {0}', result));
      } finally { db.close(); }
    } catch (e) {
      return [t('Cannot read the data back: {0}', e.message)];
    }
    if (!again.checksumValid) problems.push(t('The checksum does not match'));

    const before = documentRows(doc), after = documentRows(again);
    for (const table of Object.keys(before)) {
      if (before[table].length !== after[table].length) {
        problems.push(t('The number of rows in {0} differs ({1} → {2})', table, before[table].length, after[table].length));
        continue;
      }
      before[table].forEach((row, i) => {
        for (const column of Object.keys(row)) {
          const a = row[column], b = after[table][i][column];
          // 数字だけのコメントは、列の型のせいで "007" が 7 になる(PureRefでも同じ)。
          const same = a === b || (a instanceof Uint8Array && b instanceof Uint8Array && sameBytes(a, b))
            || (table === 'items' && column === 'comment' && a !== null && b !== null && Number(a) === Number(b));
          if (!same) problems.push(t('{0} id={1}: {2} differs', table, row.id, column));
        }
      });
    }
    return problems;
  }

  function sameBytes(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  // ---------------------------------------------------------------- 新規作成の部品

  const translation = (x, y) => [1, 0, 0, 0, 1, 0, x, y, 1];
  const centered = (w, h) => translation(-w / 2, -h / 2);
  const rectPath = (x, y, w, h) => ({
    elements: [[0, x, y], [1, x + w, y], [1, x + w, y + h], [1, x, y + h], [1, x, y]], start: 0, fillRule: 0,
  });

  function create() {
    return {
      formatVersion: '2.1', appVersion: DEFAULT_APP_VERSION, checksum: null, checksumValid: true,
      thumbnail: null, warnings: [],
      metadata: { sceneRect: null, viewTransform: null, scrollX: null, scrollY: null,
        lastSavePath: null, lastLoadPath: null },
      images: new Map(), items: [],
    };
  }

  /** 埋め込み画像を登録してidを返す。同じ内容が登録済みなら、そのidを返す。 */
  function addImage(doc, { data, width, height, format, source = '' }) {
    const checksum = md5(data);
    let id = 0;
    for (const image of doc.images.values()) {
      if (image.sourceType === 1 && image.checksum === checksum) return image.id;
      id = Math.max(id, image.id + 1);
    }
    doc.images.set(id, { id, sourceType: 1, origin: source, source, format, checksum, data, width, height });
    return id;
  }

  /** 最前面に置くアイテムを作る(doc.items には加えない)。props で上書きする。 */
  function newItem(doc, type, props) {
    let id = 0, z = 1, order = 1;
    for (const item of doc.items) {
      id = Math.max(id, item.id + 1);
      z = Math.max(z, item.z + 1);
      order = Math.max(order, item.order + 1);
    }
    const base = { id, parent: -1, type, name: null, transform: IDENTITY.slice(), order, z,
      opacity: 1, locked: 0, comment: null };
    if (type === 'image') {
      const image = doc.images.get(props.image);
      if (!image) throw new PurError('invalid-doc', t('The image is not registered'));
      Object.assign(base, { imageTransform: centered(image.width, image.height),
        bounds: rectPath(-image.width / 2, -image.height / 2, image.width, image.height),
        playbackSpeed: 1, playbackState: 0, playbackFrame: 0, flags: 1 });
    } else if (type === 'note') {
      Object.assign(base, { text: '', textColor: null, fixedSize: [-1, -1], backgroundColor: '', style: 0 });
    } else if (type === 'group') {
      Object.assign(base, { backgroundColor: null, lockMode: 1 });
    } else if (type === 'drawing') {
      Object.assign(base, { strokes: [] });
    } else {
      throw new PurError('invalid-doc', t('Invalid item type: {0}', type));
    }
    return Object.assign(base, props);
  }

  /** rgba は各0..255 */
  function newStroke(elements, { rgba = [46, 132, 170, 200], width = 5, style = 0 } = {}) {
    const [r, g, b, a] = rgba;
    return { spec: 1, color: [a, r, g, b].map((c) => c * 257), pad: 0, width,
      path: { elements, start: 0, fillRule: 0 }, point: [0, 0], style };
  }

  /** 書き出したバイト列のチェックサム(続けて保存するとき doc.checksum に入れる) */
  const checksumOf = (bytes) => parseHeader(bytes).checksum;

  root.Pur = { init, read, write, check, create, addImage, newItem, newStroke, rectPath, translation,
    md5, checksumOf, PurError };
})(typeof globalThis !== 'undefined' ? globalThis : this);
