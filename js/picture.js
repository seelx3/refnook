/*
 * 追加する画像ファイルを、PureRefに埋め込める形に整える。
 *
 *   const p = await Picture.prepare(blob);
 *   // { data: Uint8Array, format, width, height, matrix: [a,b,c,d], animated }
 *
 * PNG、JPEG、GIF、BMP、WebPは元のデータをそのまま使う。それ以外はブラウザで読めればPNGに変換する。
 * JPEGの向き情報(EXIF)は、PureRefがどう扱うか分からないので「回転なし」に書き換え、
 * 同じ見た目になる変形を matrix で返す。画素には手を加えない。
 */
(function (root) {
  'use strict';

  // EXIFの向き 1..8 を、中心を原点とした変形 [a,b,c,d] にしたもの
  const ORIENTATION = { 1: [1, 0, 0, 1], 2: [-1, 0, 0, 1], 3: [-1, 0, 0, -1], 4: [1, 0, 0, -1],
    5: [0, 1, 1, 0], 6: [0, 1, -1, 0], 7: [0, -1, -1, 0], 8: [0, -1, 1, 0] };

  const text = (d, at, n) => String.fromCharCode(...d.subarray(at, at + n));

  function formatOf(d) {
    if (text(d, 1, 3) === 'PNG') return 'png';
    if (d[0] === 0xff && d[1] === 0xd8) return 'jpg';
    if (text(d, 0, 4) === 'GIF8') return 'gif';
    if (text(d, 0, 2) === 'BM') return 'bmp';
    if (text(d, 0, 4) === 'RIFF' && text(d, 8, 4) === 'WEBP') return 'webp';
    return null;
  }

  /** JPEGの向き情報の場所と値。なければ null */
  function findOrientation(d) {
    const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
    let p = 2;
    while (p + 4 < d.length && d[p] === 0xff && d[p + 1] !== 0xda) {
      const size = view.getUint16(p + 2);
      if (d[p + 1] === 0xe1 && text(d, p + 4, 4) === 'Exif') {
        const tiff = p + 10, end = Math.min(d.length, p + 2 + size);
        if (tiff + 8 > end) return null;
        const little = d[tiff] === 0x49;
        const table = tiff + view.getUint32(tiff + 4, little);
        if (table + 2 > end) return null;
        const count = view.getUint16(table, little);
        for (let i = 0, e = table + 2; i < count && e + 12 <= end; i++, e += 12) {
          if (view.getUint16(e, little) === 0x0112) return { at: e + 8, little, value: view.getUint16(e + 8, little) };
        }
        return null;
      }
      p += 2 + size;
    }
    return null;
  }

  function isAnimatedGif(d) {
    const table = (flags) => (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
    let p = 13 + table(d[10]), frames = 0;
    while (p < d.length) {
      if (d[p] === 0x2c) { if (++frames > 1) return true; p += 10 + table(d[p + 9]) + 1; }
      else if (d[p] === 0x21) p += 2;
      else break;
      while (d[p]) p += d[p] + 1;
      p++;
    }
    return false;
  }

  async function toPng(bitmap) {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await blob.arrayBuffer());
  }

  async function prepare(blob) {
    let data = new Uint8Array(await blob.arrayBuffer());
    let format = formatOf(data), matrix = ORIENTATION[1];
    if (format === 'jpg') {
      const found = findOrientation(data);
      if (found && found.value > 1 && ORIENTATION[found.value]) {
        matrix = ORIENTATION[found.value];
        new DataView(data.buffer).setUint16(found.at, 1, found.little);
      }
    }
    const bitmap = await createImageBitmap(new Blob([data]));
    const { width, height } = bitmap;
    if (!format) { data = await toPng(bitmap); format = 'png'; }
    bitmap.close();
    return { data, format, width, height, matrix, animated: format === 'gif' && isAnimatedGif(data) };
  }

  root.Picture = { prepare };
})(globalThis);
