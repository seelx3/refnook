# RefNook

English | [日本語](README.ja.md)

[![Deployment status](https://github.com/seelx3/refnook/actions/workflows/pages/pages-build-deployment/badge.svg)](https://seelx3.github.io/refnook/)

View, edit, and save PureRef 2.x `.pur` files in your browser.

**RefNook is an unofficial tool. It is not affiliated with, endorsed by, or sponsored by Idyllic Pixel AB, the developer of PureRef.** PureRef is a trademark of Idyllic Pixel AB.

## Features

- Open, save, save as, and create `.pur` files
- Add images (drop, paste, or choose files), crop them, make them grayscale, and change their opacity
- Move, resize, rotate, flip, reorder, align, group, and lock items
- Create and edit notes
- English and Japanese interface (English by default; switch with "EN / 日本語" at the top right, and your browser remembers the choice)

All files are processed inside your browser and are never uploaded.

## Usage

Open https://seelx3.github.io/refnook/ in your browser and start using it. The site is hosted on GitHub Pages and is updated automatically from the `main` branch.

To run it locally, download this repository and open `index.html` in your browser. Either way, there is nothing to build or install. For the controls, click "Help" at the top right.

Overwriting a file in place requires a browser that supports the File System Access API, such as Chrome or Edge. In other browsers, saving downloads the file instead.

## Notes

- PureRef 1.x files are not supported.
- RefNook does not reproduce every PureRef feature. Make a copy of important files before editing them.

## Third-party software

- [sql.js](https://github.com/sql-js/sql.js) (MIT License, [license text](vendor/sql.js-LICENSE.txt))

## License

RefNook's code is released under the [MIT License](LICENSE). The copy of sql.js in `vendor/` is covered by its own license, linked above.
