/*
 * 表示言語の切り替え。既定は英語で、選んだ言語はこのブラウザに記憶する。
 *
 *   I18n.t('Saved to "{0}".', name)   // 今の言語の文を返す。{0}, {1}... に値を入れる
 *   I18n.set('ja')                    // 切り替えて、index.html の文字を置き換える
 *
 * 英語の文がそのまま辞書の鍵になる。文を足したり変えたりしたら、下の JA も合わせる
 * (漏れは tests/app.html#run で見つかる)。index.html の文は、文字の節ごとに1つの鍵になる。
 */
(function (root) {
  'use strict';

  const JA = {
    // ---- index.html
    'An unofficial tool for viewing and editing PureRef .pur files in the browser': 'PureRefの.purファイルをブラウザで見て編集できる、非公式のツール',
    'Board': 'ボード',
    'New': '新規',
    'Open': '開く',
    'Save': '保存',
    'Save as': '別名で保存',
    'Add images': '画像を追加',
    'You can also paste with Ctrl+V or drop files': 'Ctrl+Vで貼り付け、またはドロップでも追加できます',
    'Add note': 'ノートを追加',
    'Undo': '元に戻す',
    'Redo': 'やり直す',
    'Fit view': '全体を表示',
    'Help': '操作方法',
    'Language': '表示言語',
    'Edit text': '文字を編集',
    'Crop': '切り抜き',
    'Gray': 'グレー',
    'Opacity': '不透明度',
    'Flip horizontal': '左右反転',
    'Flip vertical': '上下反転',
    'Bring to front': '最前面へ',
    'Send to back': '最背面へ',
    'Align': '整列',
    'Group': 'グループ化',
    'Ungroup': 'グループ解除',
    'Duplicate': '複製',
    'Lock': 'ロック',
    'Delete': '削除',
    'Align left': '左にそろえる',
    'Align center': '左右中央',
    'Align right': '右',
    'Align top': '上にそろえる',
    'Align middle': '上下中央',
    'Align bottom': '下',
    'Space horizontally': '横に等間隔',
    'Space vertically': '縦に等間隔',
    'Same height': '高さを同じに',
    'Same width': '幅を同じに',
    'Auto arrange': '自動で並べる',
    'Packs the items together without overlapping': '重ならないように詰めて並べます',
    'Drag the corners or edges of the frame to set the area': '枠の角や辺を動かして範囲を決めます',
    'Reset to full image': '全体に戻す',
    'Cancel': 'やめる',
    'Done': '完了',
    'Menu': 'メニュー',
    'Select all': 'すべて選択',
    'Paste': '貼り付け',
    'Note text': 'ノートの文字',
    'Note formatting': 'ノートの書式',
    'Bold': '太字',
    'Bold (Ctrl+B)': '太字(Ctrl+B)',
    'Italic': '斜体',
    'Italic (Ctrl+I)': '斜体(Ctrl+I)',
    'Underline': '下線',
    'Underline (Ctrl+U)': '下線(Ctrl+U)',
    'Strike': '取消',
    'Strikethrough': '取り消し線',
    'Size': '大きさ',
    'Text color': '文字色',
    'Left': '左',
    'Center': '中央',
    'Right': '右',
    'Background': '背景',
    'Default background': '背景を既定に',
    'Width': '幅',
    'Leave empty to fit the text': '空欄なら文字に合わせます',
    'Auto': '自動',
    'Compact': '余白を狭く',
    'Open a .pur file': '.purファイルを開く',
    'Drop a file here, or choose one with the button below. Dropping images creates a new board.': 'ここにドロップするか、下のボタンで選んでください。画像をドロップすると、新しいボードを作ります。',
    'Choose a file': 'ファイルを選ぶ',
    'Supports PureRef 2.x .pur files. Everything is processed inside this browser; your files are never uploaded.': 'PureRef 2.xの.purファイルに対応。処理はこのブラウザの中だけで行い、ファイルは送信しません。',
    'RefNook is an unofficial tool. It is not affiliated with, endorsed by, or sponsored by Idyllic Pixel AB, the developer of PureRef.': 'RefNookは非公式のツールです。PureRefの開発元であるIdyllic Pixel ABとは関係がなく、承認や支援も受けていません。',
    'PureRef is a trademark of Idyllic Pixel AB. RefNook uses': 'PureRefは同社の商標です。SQLiteファイルの読み書きに',
    'sql.js (MIT License)': 'sql.js(MITライセンス)',
    'to read and write SQLite files.': 'を使っています。',
    'Close': '閉じる',

    // ---- 操作方法
    'Mouse wheel': 'ホイール',
    'Zoom in / out': '拡大・縮小',
    'Drag with the middle or right button': '中ボタンまたは右ボタンでドラッグ',
    'Pan the view (Space + drag also works)': '表示を動かす(Space+ドラッグでも可)',
    'Right-click': '右クリック',
    'Show the menu (on a touch screen, press and hold)': 'メニューを表示(タッチ操作では長押し)',
    'Adding images': '画像の追加',
    'Drop files, paste with Ctrl+V, or use “Add images”': 'ドロップ、Ctrl+Vで貼り付け、または「画像を追加」',
    'Add a note (pasting text with Ctrl+V also creates one)': 'ノートを追加(文章をCtrl+Vで貼り付けても作れます)',
    'Double-click a note, or Enter': 'ノートをダブルクリック、またはEnter',
    'Edit its text (Esc to finish)': '文字を編集(Escで完了)',
    'Click': 'クリック',
    'Select (hold Shift to add or remove)': '選択(Shiftを押しながらで追加・解除)',
    'Drag from an empty area': '何もない所からドラッグ',
    'Select everything the frame touches': '囲んで選択',
    'Double-click': 'ダブルクリック',
    'Select an item inside a group': 'グループの中身を選ぶ',
    'Drag a corner': '四隅をドラッグ',
    'Resize (Shift: free proportions, Alt: from the center)': '拡大・縮小(Shiftで縦横別々、Altで中心から)',
    'Drag the circle at the top': '上の丸をドラッグ',
    'Rotate (Shift: in 15° steps)': '回転(Shiftで15度ずつ)',
    'Arrow keys': '矢印キー',
    'Move by 1 (Shift: by 10)': '1ずつ移動(Shiftで10ずつ)',
    'Show the selection (or everything if nothing is selected)': '選択したものを表示(未選択なら全体)',
    'Crop an image (Enter to finish, Esc to cancel). The original is kept, so you can widen the area again later': '画像を切り抜く(Enterで完了、Escでやめる)。元の画像は残るので、後から広げ直せます',
    'Toggle grayscale': 'グレースケールの切り替え',
    'Group / Ungroup': 'グループ化 / グループ解除',
    'Flip horizontal / vertical': '左右反転 / 上下反転',
    'Bring to front / Send to back': '最前面へ / 最背面へ',
    'Lock / Unlock': 'ロック・解除',
    'Select all / Duplicate / Delete': 'すべて選択 / 複製 / 削除',
    'Undo / Redo': '元に戻す / やり直す',

    // ---- app.js
    'Unsupported image format': '表示できない形式',
    'Externally linked image': '外部リンクの画像',
    'Loading…': '読み込み中…',
    'Could not load the file.': '読み込みに失敗しました。',
    'Preparing…': '準備中…',
    'Could not get ready.': '準備に失敗しました。',
    'Adding images…': '画像を追加中…',
    'Could not add the images.': '画像の追加に失敗しました。',
    'Saving…': '保存中…',
    'Could not save the file.': '保存に失敗しました。',
    'Cannot open the file.': 'ファイルを開けません。',
    'Cannot save the file.': '保存できません。',
    'Externally linked images: {0}. A browser cannot read them, so only their frames are shown (they are kept when you save).': '外部リンクの画像が{0}枚あります。ブラウザからは読めないため、枠だけ表示します(保存しても失われません)',
    'You have unsaved changes. Discard them and continue?': '保存していない変更があります。破棄して続けますか?',
    'Discard changes': '破棄して続ける',
    'Saving was stopped because the written data did not match the board.': '書き出した内容の照合で違いが見つかったため、保存を中止しました。',
    'The file was written, but it could not be read back to verify it. Please save again.': '書き込みましたが、読み直して確かめられませんでした。もう一度保存してください。',
    'The file does not match what was written. Save again, or use “Save as”.': '書き込んだ内容がファイルと一致しません。もう一度保存するか、「別名で保存」を使ってください。',
    'Another app changed this file while it was being saved. If you save again, you will be asked whether to overwrite it.': '保存中に、別のアプリがこのファイルを変更しました。もう一度保存すると、上書きしてよいか確認します。',
    'Could not write to the file. Your changes are still here. Check that no other app is using the file and save again, or use “Save as”.': 'ファイルに書き込めませんでした。変更はこの画面に残っています。別のアプリがファイルを使っていないか確かめて保存し直すか、「別名で保存」を使ってください。',
    '“{0}” has been changed by another app since you opened it. Overwriting it will lose those changes.': '「{0}」は、開いた後に別のアプリで変更されています。上書きすると、その変更は失われます。',
    'This file has the problems below. Overwriting it cannot be undone. “Save as” keeps the original file.': 'このファイルには次の問題があります。上書きすると元に戻せません。「別名で保存」なら元のファイルが残ります。',
    'Overwrite': '上書きする',
    'Saved to “{0}”.': '「{0}」に保存しました。',
    'Saved to “{0}”. The name does not end in “.pur”, so rename the file before opening it in PureRef.': '「{0}」に保存しました。名前の最後に「.pur」が付いていないので、PureRefで開く前にファイル名を変えてください。',
    'Downloaded “{0}”.': '「{0}」をダウンロードしました。',
    'RefNook has been updated. The new version will be used the next time you open it.': 'RefNookの新しい版を受け取りました。次に開いたときから使われます。',
    'Images on this page cannot be added by dropping them. Right-click the image to copy it, then paste it here.': 'このサイトの画像は、ドロップでは受け取れません。画像を右クリックでコピーして、ここに貼り付けてください。',
    'Untitled': '無題',
    'This browser cannot paste from the menu. Press Ctrl+V instead.': 'このブラウザでは、メニューから貼り付けられません。Ctrl+Vを使ってください。',
    'The clipboard could not be read. Allow clipboard access for this page in the browser, or press Ctrl+V instead.': 'クリップボードを読めませんでした。ブラウザでこのページにクリップボードの使用を許可するか、Ctrl+Vを使ってください。',
    'There is no image or text to paste. If you copied image files, press Ctrl+V instead.': '貼り付けられる画像や文章がありません。画像ファイルをコピーした場合は、Ctrl+Vを使ってください。',
    'These files could not be read as images:': '次のファイルは画像として読めませんでした。',
    'This image cannot be cropped.': 'この画像は切り抜けません。',
    'This note contains tables or images that cannot be edited here. They will be lost if you edit it.': 'このノートには、この画面で編集できない表や画像が含まれています。編集すると失われます。',
    'Edit anyway': '編集する',
    'You have unsaved changes': '保存していない変更があります',
    '{0} selected': '{0}個を選択',
    'Unlock': 'ロック解除',

    // ---- pur.js
    'The data ends unexpectedly': 'データが途中で終わっています',
    'A length value is too large': '長さの値が大きすぎます',
    'A string has an invalid length': '文字列の長さが不正です',
    'There is unexpected extra data': '余分なデータがあります',
    'This is not a PureRef file, or it is damaged': 'PureRefのファイルではないか、壊れています',
    'This is a PureRef 1.x file, which is not supported': 'PureRef 1.x形式のファイルです(未対応)',
    'This file uses a newer format that is not supported (format version {0})': '未対応の新しい形式です(形式版 {0})',
    'The file length does not match its header': 'ファイルの長さがヘッダーの記載と合いません',
    'The thumbnail is too large': 'サムネイルが大きすぎます',
    'A value has an unexpected type ({0})': '値の型が想定と違います({0})',
    '{0} numbers are required': '数値が{0}個必要です',
    'A path has an invalid number of points': 'パスの点の数が不正です',
    'A sort order value is invalid': '並び順の値が不正です',
    'A sort order denominator is invalid': '並び順の分母が不正です',
    'sql.js is not loaded': 'sql.jsが読み込まれていません',
    'Call await Pur.init() first': '先に await Pur.init() を呼んでください',
    'Unknown column {0} will be lost when you save': '未知の列 {0} は保存時に失われます',
    'Table {0} is missing or damaged': '{0} テーブルがないか、壊れています',
    'Table {0} is missing columns: {1}': '{0} に列がありません: {1}',
    '{0} has no value': '{0} の値がありません',
    'A value is not binary data': '値がバイト列ではありません',
    'Cannot read the database: {0}': 'データベースを読めません: {0}',
    'The checksum does not match. The file may be damaged': 'チェックサムが一致しません。ファイルが壊れている可能性があります',
    'This file was made by a newer PureRef (data version {0})': '新しいPureRefのファイルです(データ版 {0})',
    'Unknown table {0} will be lost when you save': '未知のテーブル {0} は保存時に失われます',
    'Item {0}, position': 'アイテム{0}の位置',
    'Item {0}, sort order': 'アイテム{0}の並び順',
    'Item {0}: image data {1} is missing': 'アイテム{0}: 画像データ{1}がありません',
    'Item {0}, image position': 'アイテム{0}の画像位置',
    'Item {0}, crop': 'アイテム{0}の切り抜き',
    'Item {0}, size': 'アイテム{0}の寸法',
    'Item {0}, strokes': 'アイテム{0}の線',
    'Item {0}: unknown type': 'アイテム{0}: 種類が分かりません',
    'Scene area': 'シーンの範囲',
    'View position': '表示位置',
    'Item {0}: its parent was invalid, so it was moved to the top level': 'アイテム{0}: 親の指定が不正なため、最上位に移しました',
    'Some items have the same id': 'アイテムのidが重複しています',
    'Item {0} has an invalid parent': 'アイテム{0}の親の指定が不正です',
    'The position of item {0} is not a number': 'アイテム{0}の位置が数値ではありません',
    'Item {0} has an invalid type: {1}': 'アイテム{0}の種類が不正です: {1}',
    'Database check: {0}': 'データベースの検査: {0}',
    'Cannot read the data back: {0}': '読み直せません: {0}',
    'The checksum does not match': 'チェックサムが一致しません',
    'The number of rows in {0} differs ({1} → {2})': '{0} の件数が違います({1} → {2})',
    '{0} id={1}: {2} differs': '{0} id={1} の {2} が違います',
    'The image is not registered': '画像が登録されていません',
    'Invalid item type: {0}': 'アイテムの種類が不正です: {0}',
  };

  const STORE = 'refnook.language';
  const ATTRIBUTES = ['title', 'aria-label', 'placeholder', 'content'];
  let language = 'en';

  const lookup = (text) => (language === 'ja' && Object.hasOwn(JA, text) ? JA[text] : text);
  const t = (text, ...values) => lookup(text).replace(/\{(\d)\}/g, (_, i) => values[i]);

  // index.html の文字を読み込み時に控える。後から入るファイル名やノートの文字は対象にならない。
  const slots = [];
  const known = (text) => Object.hasOwn(JA, text.trim());
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, original = node.data;
    if (known(original)) slots.push(() => { node.data = language === 'en' ? original : lookup(original.trim()); });
  }
  for (const element of document.querySelectorAll(ATTRIBUTES.map((a) => `[${a}]`).join())) {
    for (const name of ATTRIBUTES) {
      const original = element.getAttribute(name);
      if (original && known(original)) slots.push(() => element.setAttribute(name, lookup(original)));
    }
  }

  function show() {
    document.documentElement.lang = language;
    for (const update of slots) update();
    for (const button of document.querySelectorAll('[data-language]')) {
      button.setAttribute('aria-pressed', String(button.dataset.language === language));
    }
  }

  function set(next) {
    language = next === 'ja' ? 'ja' : 'en';
    try { localStorage.setItem(STORE, language); } catch (e) { /* 記憶できない環境では、その場だけ切り替わる */ }
    show();
  }

  try { if (localStorage.getItem(STORE) === 'ja') language = 'ja'; } catch (e) { /* 既定の英語のまま */ }
  show();

  root.I18n = { t, set, get language() { return language; }, JA };
})(globalThis);
