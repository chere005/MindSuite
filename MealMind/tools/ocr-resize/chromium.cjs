// The web and MindSuite Desktop resampler, run in Electron's Chromium for the
// OCR resize fixtures: the app's OWN app/src/ocr/prepare.web.ts (bundled by
// make-fixtures.mjs into <bundle.js>, global `Prepare`), handed each photo as
// a blob: URL as the web picker hands it.
//   <photo.jpg>  -> <out.png>: the resized pixels, exactly as the engine reads
//                   them there (PNG, so nothing is re-encoded).
//   <sideways.jpg> (EXIF 6) -> <out.json>: its size and how far its pixels are
//                   from the upright photo's, so the test can require that
//                   Chromium (with prepare.web.ts's orientation check) reads
//                   it upright.
// Usage: electron chromium.cjs <bundle.js> <photo.jpg> <out.png> <sideways.jpg> <out.json>
'use strict';
const { app, BrowserWindow } = require('electron');
// An uncaught error ends the test with its message. Electron's own answer is an error box, with a ding, that waits for a click.
process.on('uncaughtException', error => { console.error(error); app.exit(1); });
const { readFileSync, writeFileSync } = require('node:fs');

const [bundle, photo, outPng, sideways, outJson] = process.argv.slice(-5);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('about:blank');
  await win.webContents.executeJavaScript(readFileSync(bundle, 'utf8') + '\n;0');
  const b64 = (f) => JSON.stringify(readFileSync(f).toString('base64'));
  const result = await win.webContents.executeJavaScript(`(async () => {
    const blobUrl = (b) => URL.createObjectURL(new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))]));
    const a = await Prepare.preparePicture(blobUrl(${b64(photo)}));
    const b = await Prepare.preparePicture(blobUrl(${b64(sideways)}));
    if (!a.pixels || !b.pixels) throw new Error('prepare.web.ts did not resize');
    let sum = 0;
    const same = a.pixels.width === b.pixels.width && a.pixels.height === b.pixels.height;
    if (same) for (let i = 0; i < a.pixels.data.length; i += 4) for (let k = 0; k < 3; k++) sum += Math.abs(a.pixels.data[i + k] - b.pixels.data[i + k]);
    const report = { width: b.pixels.width, height: b.pixels.height, platformDecoded: !!b.platformDecoded,
      meanAbsDiffFromUpright: same ? +(sum / (a.pixels.width * a.pixels.height * 3)).toFixed(3) : null };
    const canvas = document.createElement('canvas');
    canvas.width = a.pixels.width; canvas.height = a.pixels.height;
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(a.pixels.data.buffer, a.pixels.data.byteOffset, a.pixels.data.length), a.pixels.width, a.pixels.height), 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const out = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode(...out.subarray(i, i + 0x8000));
    return { png: btoa(s), report };
  })()`);
  writeFileSync(outPng, Buffer.from(result.png, 'base64'));
  writeFileSync(outJson, JSON.stringify(result.report, null, 2) + '\n');
  app.exit(0);
}).catch((err) => { console.error(err); app.exit(1); });
