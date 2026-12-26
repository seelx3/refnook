/*
 * ノートのHTML(Qtのリッチテキスト)を行に組み、canvasに描く。
 * HTMLはDOMParserで解析するだけで、ページには挿入しない(スクリプトも画像の読み込みも起きない)。
 *
 *   const box = Note.layout(item);   // { width, height, padding, lines }  余白を含む寸法
 *   Note.draw(ctx, box);             // 原点は左上
 *
 * 編集するときは、解析した段落から編集欄の中身を作り、終わったらQtの形式のHTMLに直す。
 *   const parsed = Note.parse(item.text, color);   // { base, list }
 *   Note.fill(element, parsed);
 *   const html = Note.collect(element, parsed.base);
 */
(function (root) {
  'use strict';

  const LINE_HEIGHT = 1.36; // Open Sans
  const BLOCKS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'UL', 'OL', 'TABLE', 'TR', 'PRE', 'BLOCKQUOTE', 'HR']);
  const HEADINGS = { H1: 2, H2: 1.5, H3: 1.17, H4: 1, H5: 0.83, H6: 0.67 };
  const measure = document.createElement('canvas').getContext('2d');
  const cache = new Map();

  function pixels(value, current) {
    const m = /^([\d.]+)(px|pt|em|%)$/.exec(value);
    if (!m) return current;
    return m[1] * { px: 1, pt: 4 / 3, em: current, '%': current / 100 }[m[2]] || current;
  }

  function inherit(el, base) {
    const s = { ...base }, css = el.style, tag = el.tagName;
    if (tag === 'B' || tag === 'STRONG') s.weight = 'bold';
    if (tag === 'I' || tag === 'EM') s.italic = true;
    if (tag === 'U') s.underline = true;
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') s.strike = true;
    if (tag === 'A') { s.underline = true; s.color = '#6db3ff'; s.href = el.getAttribute('href') || ''; }
    if (tag === 'PRE') s.pre = true;
    if (HEADINGS[tag]) { s.size *= HEADINGS[tag]; s.weight = 'bold'; }
    if (tag === 'CENTER' || el.getAttribute('align')) s.align = el.getAttribute('align') || 'center';
    if (tag === 'FONT' && el.getAttribute('color')) s.color = el.getAttribute('color');
    if (css.fontFamily) s.family = css.fontFamily;
    if (css.fontSize) s.size = pixels(css.fontSize, s.size);
    if (css.fontWeight) s.weight = css.fontWeight;
    if (css.fontStyle) s.italic = css.fontStyle !== 'normal';
    if (css.color) s.color = css.color;
    if (css.textAlign) s.align = css.textAlign;
    if (css.whiteSpace) s.pre = css.whiteSpace.startsWith('pre');
    const line = css.textDecorationLine || css.textDecoration;
    if (line.includes('none')) s.underline = s.strike = false;
    if (line.includes('underline')) s.underline = true;
    if (line.includes('line-through')) s.strike = true;
    s.font = `${s.italic ? 'italic ' : ''}${s.weight} ${s.size}px ${s.family}, "Open Sans", "Segoe UI", "Yu Gothic UI", "Hiragino Sans", sans-serif`;
    return s;
  }

  const defaults = (color) => ({ family: '"Open Sans"', size: 22, weight: '400', italic: false, underline: false,
    strike: false, color, align: 'left', pre: false, href: null });

  /** HTMLを { base: 本文の書式, list: 段落の配列 } にする。段落 = { style, indent, marker, runs: [{ text, style }] } */
  function parse(html, color) {
    const body = new DOMParser().parseFromString(html, 'text/html').body;
    const base = inherit(body, defaults(color));
    // Qtは空白をそのまま保つ指定を、<p>ではなく<style>に書く
    if (/name="qrichtext"/.test(html)) base.pre = true;
    return { base, list: paragraphs(body, base) };
  }

  function paragraphs(body, base) {
    const result = [];
    let current = null;
    const open = (style, indent) => { current = { style, indent, marker: null, runs: [] }; result.push(current); };
    const walk = (node, style, indent) => {
      if (node.nodeType === Node.TEXT_NODE) {
        let text = node.data;
        if (!style.pre) text = text.replace(/\s+/g, ' ');
        if (!current && !text.trim()) return; // 段落と段落の間の改行
        if (!current) open(style, indent);
        text.split(/\r?\n/).forEach((part, i) => {
          if (i) open(style, indent);
          if (part) current.runs.push({ text: part.replace(/\t/g, '    '), style });
        });
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.tagName === 'STYLE' || node.tagName === 'SCRIPT') return;
      const tag = node.tagName, s = inherit(node, style);
      if (tag === 'BR') { if (!current) open(s, indent); open(s, indent); return; }
      const block = BLOCKS.has(tag);
      const level = /-qt-list-indent:\s*(\d+)/.exec(node.getAttribute('style') || '');
      const inner = tag !== 'UL' && tag !== 'OL' ? indent : level ? Number(level[1]) : indent + 1;
      if (tag === 'P' || tag === 'LI' || HEADINGS[tag]) {
        open(s, inner);
        if (tag === 'LI') {
          const list = node.parentElement;
          const number = [...list.children].indexOf(node) + 1;
          current.marker = list.tagName === 'OL' ? `${number}. ` : '• ';
        }
      } else if (block) current = null;
      const mine = current;
      for (const child of node.childNodes) walk(child, s, inner);
      // Qtは空の段落を <br /> 1つで表す。それで行が増えないようにする。
      if ((tag === 'P' || tag === 'LI') && mine && !mine.runs.length && result[result.length - 1] !== mine
        && !result[result.length - 1].runs.length) result.pop();
      if (block) current = null;
    };
    for (const node of body.childNodes) walk(node, base, 0);
    return result;
  }

  // 日本語は1文字ずつ、それ以外は単語ごとに折り返す。
  const TOKENS = /\s+|[\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]|[^\s\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]+/gu;

  function breakLines(paragraph, limit) {
    const lines = [];
    let line;
    const start = () => { line = { pieces: [], width: 0, height: 0, ascent: 0, align: paragraph.style.align }; lines.push(line); };
    const put = (text, style, width) => {
      const last = line.pieces[line.pieces.length - 1];
      if (last && last.style === style) { last.text += text; last.width += width; }
      else line.pieces.push({ text, style, x: line.width, width });
      line.width += width;
      line.height = Math.max(line.height, style.size * LINE_HEIGHT);
      line.ascent = Math.max(line.ascent, style.size * 1.07);
    };
    start();
    const { marker, style: own, runs } = paragraph;
    for (const { text, style } of marker ? [{ text: marker, style: runs.length ? runs[0].style : own }, ...runs] : runs) {
      measure.font = style.font;
      for (const token of limit === Infinity ? [text] : text.match(TOKENS) || []) {
        const width = measure.measureText(token).width;
        if (line.width + width <= limit) { put(token, style, width); continue; }
        if (/^\s/.test(token)) { start(); continue; }
        if (line.width) start();
        if (width <= limit) { put(token, style, width); continue; }
        for (const ch of token) {
          const w = measure.measureText(ch).width;
          if (line.width && line.width + w > limit) start();
          put(ch, style, w);
        }
      }
    }
    for (const l of lines) {
      if (!l.height) { l.height = paragraph.style.size * LINE_HEIGHT; l.ascent = paragraph.style.size * 1.07; }
      l.indent = paragraph.indent * 24;
    }
    return lines;
  }

  function layout(item) {
    const color = item.textColor ? argb(item.textColor) : '#eaeaea';
    const [fixedWidth, fixedHeight] = item.fixedSize;
    const key = JSON.stringify([item.text, color, fixedWidth, fixedHeight, item.style]);
    let box = cache.get(key);
    if (box) return box;
    const padding = item.style === 0 ? 16 : 4;
    const limit = fixedWidth >= 0 ? Math.max(1, fixedWidth - padding * 2) : Infinity;
    const lines = parse(item.text, color).list
      .flatMap((p) => breakLines(p, limit === Infinity ? limit : Math.max(1, limit - p.indent * 24)));
    let height = 0, width = 0;
    for (const line of lines) { line.y = height; height += line.height; width = Math.max(width, line.width + line.indent); }
    if (!lines.length) height = 22 * LINE_HEIGHT;
    box = { lines, padding, fixed: fixedWidth >= 0, needed: height + padding * 2,
      width: fixedWidth >= 0 ? fixedWidth : width + padding * 2,
      height: fixedHeight >= 0 ? fixedHeight : height + padding * 2 };
    if (cache.size > 2000) cache.clear();
    cache.set(key, box);
    return box;
  }

  function draw(ctx, box) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, box.width, box.height);
    if (box.fixed) ctx.clip();
    ctx.textBaseline = 'alphabetic';
    const inner = box.width - box.padding * 2;
    for (const line of box.lines) {
      const free = inner - line.width - line.indent;
      const left = box.padding + line.indent + (line.align === 'center' ? free / 2 : line.align === 'right' ? free : 0);
      const base = box.padding + line.y + line.ascent;
      for (const { text, style, x, width } of line.pieces) {
        ctx.font = style.font;
        ctx.fillStyle = style.color;
        ctx.fillText(text, left + x, base);
        const rule = Math.max(1, style.size / 16);
        if (style.underline) ctx.fillRect(left + x, base + style.size * 0.1, width, rule);
        if (style.strike) ctx.fillRect(left + x, base - style.size * 0.3, width, rule);
      }
    }
    ctx.restore();
  }

  /** PureRefの #AARRGGBB をCSSの色にする */
  function argb(color) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{6})$/i.exec(color);
    return m ? `#${m[2]}${m[1]}` : color;
  }

  // ---------------------------------------------------------------- 編集

  function hex(color) {
    measure.fillStyle = '#000';
    measure.fillStyle = color;
    return measure.fillStyle;
  }

  /** base と違うところだけをCSSにする */
  function css(style, base) {
    const out = [];
    if (style.family !== base.family) out.push(`font-family:${style.family.replace(/"/g, "'")}`);
    if (style.size !== base.size) out.push(`font-size:${Math.round(style.size * 100) / 100}px`);
    if (weight(style) !== weight(base)) out.push(`font-weight:${weight(style)}`);
    if (style.italic !== base.italic) out.push(`font-style:${style.italic ? 'italic' : 'normal'}`);
    const line = [style.underline && 'underline', style.strike && 'line-through'].filter(Boolean).join(' ');
    if (line) out.push(`text-decoration:${line}`);
    if (hex(style.color) !== hex(base.color)) out.push(`color:${hex(style.color)}`);
    return out.length ? ` ${out.join('; ')};` : '';
  }
  const weight = (s) => ({ normal: '400', bold: '700' }[s.weight] || String(s.weight));
  const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function blocks({ base, list }) {
    let html = '', group = null;
    const close = () => { if (group) html += `</${group.tag}>`; group = null; };
    for (const p of list) {
      const tag = !p.marker ? null : p.marker === '• ' ? 'ul' : 'ol';
      if (group && (group.tag !== tag || group.indent !== p.indent)) close();
      if (tag && !group) {
        group = { tag, indent: p.indent };
        html += `<${tag} style="margin-top: 0px; margin-bottom: 0px; margin-left: 0px; margin-right: 0px; -qt-list-indent: ${p.indent};">`;
      }
      const align = ['center', 'right', 'justify'].includes(p.style.align) ? ` align="${p.style.align}"` : '';
      const inner = p.runs.map(({ text, style }) => {
        const own = css(style, base);
        const span = own ? `<span style="${escape(own)}">${escape(text)}</span>` : escape(text);
        return style.href === null ? span : `<a href="${escape(style.href)}">${span}</a>`;
      }).join('');
      html += `<${tag ? 'li' : 'p'}${align} style="${inner ? '' : '-qt-paragraph-type:empty;'} margin-top:0px; margin-bottom:0px; margin-left:0px; margin-right:0px; -qt-block-indent:0; text-indent:0px;">${inner || '<br />'}</${tag ? 'li' : 'p'}>`;
    }
    close();
    return html;
  }

  function fill(element, parsed) {
    const { base } = parsed;
    element.style.fontFamily = `${base.family}, "Open Sans", "Segoe UI", "Yu Gothic UI", "Hiragino Sans", sans-serif`;
    element.style.fontSize = `${base.size}px`;
    element.style.fontWeight = weight(base);
    element.style.fontStyle = base.italic ? 'italic' : 'normal';
    element.style.color = base.color;
    // blocks() は文字をすべてエスケープし、決まったタグと属性しか出さない
    element.innerHTML = blocks(parsed.list.length ? parsed : { base, list: parse('<p><br></p>', base.color).list });
  }

  /**
   * 段落の文字サイズを、中の文字でいちばん小さいものにそろえる。
   * CSSの行は段落自身の文字サイズより低くならないため、小さい文字だけの行がcanvasより高くなるのを防ぐ。
   */
  function tidy(element) {
    for (const p of element.querySelectorAll('p, li')) {
      const nodes = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      let least = Infinity;
      while (nodes.nextNode()) {
        // 段落の直下の文字は段落のサイズに従うので、変えられない
        if (nodes.currentNode.parentNode === p) { least = Infinity; break; }
        least = Math.min(least, parseFloat(getComputedStyle(nodes.currentNode.parentNode).fontSize) || Infinity);
      }
      if (least < Infinity) p.style.fontSize = `${least}px`;
    }
  }

  function collect(element, base) {
    const copy = element.cloneNode(true);
    // 段落の末尾の<br>は、ブラウザがカーソルを置くために足したもの
    for (const br of copy.querySelectorAll('br')) {
      const p = br.closest('p,li,div');
      if (p && p !== copy && p.textContent) {
        const rest = document.createRange();
        rest.setStartAfter(br); rest.setEnd(p, p.childNodes.length);
        if (!rest.toString() && !rest.cloneContents().querySelector('br')) br.remove();
      }
    }
    const body = new DOMParser().parseFromString(copy.innerHTML, 'text/html').body;
    const list = paragraphs(body, { ...base, pre: true });
    const font = base.family.split(',')[0].replace(/["']/g, '').trim();
    const color = hex(base.color) === '#eaeaea' ? '' : ` color:${hex(base.color)};`;
    return '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.0//EN" "http://www.w3.org/TR/REC-html40/strict.dtd">\n'
      + '<html><head><meta name="qrichtext" content="1" /><meta charset="utf-8" /><style type="text/css">\np, li { white-space: pre-wrap; }\n</style></head>'
      + `<body style=" font-family:'${escape(font)}'; font-size:${base.size}px; font-weight:${weight(base)}; font-style:${base.italic ? 'italic' : 'normal'};${color}">\n`
      + `${blocks({ base, list })}</body></html>`;
  }

  root.Note = { layout, draw, argb, parse, fill, tidy, collect, hex };
})(globalThis);
