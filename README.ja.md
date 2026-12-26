# RefNook

[English](README.md) | 日本語

[![公開状況](https://github.com/seelx3/refnook/actions/workflows/pages/pages-build-deployment/badge.svg)](https://seelx3.github.io/refnook/)

PureRef 2.xの`.pur`ファイルを、ブラウザで見て、編集して、保存できるツールです。

**RefNookは非公式のツールです。PureRefの開発元であるIdyllic Pixel ABとは関係がなく、承認や支援も受けていません。** PureRefは同社の商標です。

## できること

- `.pur`ファイルの表示、上書き保存、別名保存、新規作成
- 画像の追加(ドロップ、貼り付け、ファイル選択)、切り抜き、グレースケール、不透明度
- 移動、拡大縮小、回転、反転、重ね順、整列、グループ化、ロック
- ノートの作成と編集
- 英語と日本語の表示(既定は英語。画面右上の「EN / 日本語」で切り替え、選んだ言語はブラウザが記憶します)

ファイルの処理はすべてブラウザの中で行い、外部へは送信しません。

## 使い方

公開サイト https://seelx3.github.io/refnook/ をブラウザで開くと、そのまま使えます。このサイトはGitHub Pagesで公開していて、`main`ブランチの内容が自動で反映されます。

手元で使う場合は、このリポジトリをダウンロードして`index.html`をブラウザで開きます。どちらの場合も、ビルドやインストールは不要です。操作方法は、画面右上の「操作方法」(英語表示では「Help」)で確認できます。

上書き保存には、File System Access APIに対応したブラウザ(ChromeやEdgeなど)が必要です。それ以外ではダウンロードになります。

## 注意

- PureRef 1.xのファイルには対応していません。
- PureRefのすべての機能を再現するものではありません。大切なファイルは、コピーを取ってから編集してください。

## 使用しているソフトウェア

- [sql.js](https://github.com/sql-js/sql.js)(MITライセンス、[ライセンス文](vendor/sql.js-LICENSE.txt))

## ライセンス

RefNookのコードは[MITライセンス](LICENSE)です。`vendor/`にあるsql.jsには、上記のsql.js自身のライセンスが適用されます。
