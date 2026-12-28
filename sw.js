/*
 * オフラインで使うためのService Worker。https:のときだけ、js/app.js が登録する。
 *
 * 画面のファイルをすべて手元に控え、いつも控えから表示する。最新版の確認は表示した後に行い、
 * 変わっていれば控えを入れ替える(新しい版は次に開いたときから使われる)。中身を比べるので、版番号はない。
 * 公開するファイルを足したり消したりしたら、下の FILES も合わせる(漏れは tests/app.html#run で見つかる)。
 *
 * 扱うのは FILES だけ。開いた .pur や画像はここを通らず、控えにも入らない。
 */
'use strict';

const CACHE = 'refnook';
const FILES = [
  'index.html', 'style.css', 'favicon.svg', 'manifest.webmanifest',
  'js/i18n.js', 'js/pur.js', 'js/note.js', 'js/picture.js', 'js/app.js',
  'vendor/sql-wasm-inline.js', 'vendor/sql.js-LICENSE.txt',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
];
const ROOT = new URL('./', self.location).href;
const URLS = new Set(FILES.map((path) => ROOT + path));

/** 最新のファイルをすべて受け取ってから控えを入れ替える。1つでも失敗したら何も変えない。戻り値は、控えが変わったかどうか。 */
async function refresh() {
  const latest = await Promise.all([...URLS].map(async (url) => {
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`${response.status} ${url}`);
    return { url, response, bytes: new Uint8Array(await response.clone().arrayBuffer()) };
  }));
  const cache = await caches.open(CACHE);
  const changed = [];
  for (const { url, response, bytes } of latest) {
    const old = await cache.match(url);
    const before = old && new Uint8Array(await old.arrayBuffer());
    if (!before || before.length !== bytes.length || before.some((v, i) => v !== bytes[i])) changed.push([url, response]);
  }
  await Promise.all(changed.map(([url, response]) => cache.put(url, response)));
  for (const { url } of await cache.keys()) if (!URLS.has(url)) await cache.delete(url);
  return changed.length > 0;
}

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(refresh()); });

self.addEventListener('message', (e) => {
  if (e.data !== 'refresh') return;
  // オフラインなら確認できないだけなので、控えのまま使い続ける
  e.waitUntil(refresh().then((changed) => { if (changed) e.source.postMessage('updated'); }, () => {}));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const address = new URL(e.request.url);
  address.search = address.hash = '';
  const url = address.href === ROOT ? ROOT + 'index.html' : address.href;
  if (URLS.has(url)) e.respondWith(caches.open(CACHE).then((cache) => cache.match(url)).then((found) => found || fetch(e.request)));
});
