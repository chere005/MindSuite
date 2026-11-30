// The web and MindSuite Desktop resampler, run in Electron's Chromium for the
// OCR resize fixtures: the same steps as app/src/ocr/prepare.web.ts
// (createImageBitmap, then createImageBitmap resizeQuality 'high' to the exact
// size, read back from a canvas), stored as a PNG so the fixture holds exactly
// the pixels the engine reads there.
// Usage: electron chromium.cjs <in.jpg> <out.png> <width> <height>
'use strict';
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');

const [input, output, width, height] = process.argv.slice(-4);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('about:blank');
  const b64 = readFileSync(input).toString('base64');
  const png = await win.webContents.executeJavaScript(`(async () => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const scaled = await createImageBitmap(bitmap, { resizeWidth: ${Number(width)}, resizeHeight: ${Number(height)}, resizeQuality: 'high' });
    const canvas = document.createElement('canvas');
    canvas.width = ${Number(width)}; canvas.height = ${Number(height)};
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(scaled, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const out = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode(...out.subarray(i, i + 0x8000));
    return btoa(s);
  })()`);
  writeFileSync(output, Buffer.from(png, 'base64'));
  app.exit(0);
}).catch((err) => { console.error(err); app.exit(1); });
