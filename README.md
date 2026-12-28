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
- Install it as an app and use it offline
- English and Japanese interface (English by default; switch with "EN / 日本語" at the top right, and your browser remembers the choice)

All files are processed inside your browser and are never uploaded.

## Usage

Open https://seelx3.github.io/refnook/ in your browser and start using it. The site is hosted on GitHub Pages and is updated automatically from the `main` branch.

To use it like a separate app, install it:

- **Android (Chrome):** open the site, then choose "Add to Home screen" or "Install app" from the ⋮ menu.
- **PC (Chrome or Edge):** open the site, then click the install icon in the address bar.

After the first visit, RefNook also works offline. When a new version is published, it is downloaded in the background and used the next time you open RefNook. To open a `.pur` file in the installed app, start RefNook and choose the file from there.

To run it locally, download this repository and open `index.html` in your browser. Either way, there is nothing to build or install. For the controls, click "Help" at the top right.

Overwriting a file in place requires a browser that supports the File System Access API, such as Chrome or Edge. In other browsers, saving downloads the file instead. On Android, the `.pur` extension may be missing after "Save as"; RefNook tells you when that happens, so rename the file.

## Notes

- PureRef 1.x files are not supported.
- RefNook does not reproduce every PureRef feature. Make a copy of important files before editing them.

## Third-party software

- [sql.js](https://github.com/sql-js/sql.js) (MIT License, [license text](vendor/sql.js-LICENSE.txt))

## License

RefNook's code is released under the [MIT License](LICENSE). The copy of sql.js in `vendor/` is covered by its own license, linked above.
