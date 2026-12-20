'use strict';

const { readlink } = require('node:fs/promises');

function dateLabel(date, timeZone) {
  const format = zone => new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', day: 'numeric' });
  let formatter;
  try { formatter = format(timeZone); } catch { formatter = format(undefined); }
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return { weekday: parts.weekday.toUpperCase(), day: parts.day };
}

async function macTimeZone() {
  // Read the current system zone. A running Electron main process can retain its original default zone.
  const link = await readlink('/etc/localtime').catch(() => '');
  return link.split('/zoneinfo/')[1];
}

/** Load the packaged face before measuring the date in the isolated renderer. */
async function paintDockIcon({ weekday, day }, bytes) {
  const source = Uint8Array.from(atob(bytes), c => c.charCodeAt(0));
  const fontFace = new FontFace('Source Sans 3', source, { weight: '200 900' });
  document.fonts.add(await fontFace.load());
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / 100, canvas.height / 100);

  function gradient(endX, colors) {
    const paint = ctx.createLinearGradient(0, 6, endX, 92);
    colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
    return paint;
  }

  const edge = new Path2D(
    'M50 6 C70 6 80 6 87 14 C93 21 93 32 93 49 C93 67 93 78 86 86 ' +
    'C79 92 67 92 50 92 C33 92 21 92 14 86 C7 78 7 67 7 49 C7 32 7 21 13 14 C20 6 30 6 50 6 Z',
  );
  ctx.fillStyle = gradient(0, ['#67786f', '#334239', '#111b16']);
  ctx.fill(edge);
  const face = new Path2D();
  face.addPath(edge, new DOMMatrix().translate(50, 49).scale(0.983).translate(-50, -49));
  ctx.clip(face);
  ctx.fillStyle = gradient(35, ['#2d3b34', '#1d2922', '#121d17']);
  ctx.fillRect(0, 0, 100, 100);

  function drawCentered(value, { font, color, centerY, maxWidth, widthScale }) {
    ctx.save();
    ctx.font = font;
    const {
      actualBoundingBoxLeft: left, actualBoundingBoxRight: right,
      actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent,
    } = ctx.measureText(value);
    // Fit wide dates such as 30 without reducing their height at Dock size.
    ctx.translate(50, centerY);
    ctx.scale(Math.min(widthScale, maxWidth / (left + right)), 1);
    ctx.fillStyle = color;
    ctx.fillText(value, (left - right) / 2, (ascent - descent) / 2);
    ctx.restore();
  }
  drawCentered(weekday, { font: '500 22px "Source Sans 3"', color: '#effcf6', centerY: 19.5, maxWidth: 56, widthScale: 0.95 });
  drawCentered(day, { font: '600 73px "Source Sans 3"', color: '#75efb8', centerY: 57.25, maxWidth: 74, widthScale: 0.88 });
  return canvas.toDataURL('image/png');
}

async function renderDockIcon(label, { nativeImage, WebContentsView }) {
  const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } });
  const contents = view.webContents;
  try {
    await contents.loadURL('data:text/html,<meta http-equiv="Content-Security-Policy" content="default-src %27none%27">');
    const bytes = await require('node:fs/promises').readFile(require('node:path').join(__dirname, 'shell/fonts/source-sans-3.woff2'), 'base64');
    const png = await contents.executeJavaScript(`(${paintDockIcon})(${JSON.stringify(label)}, ${JSON.stringify(bytes)})`);
    const image = nativeImage.createFromDataURL(png);
    if (image.isEmpty()) throw new Error('Could not render the CalMind Dock icon.');
    return image;
  } finally {
    if (!contents.isDestroyed()) contents.close();
  }
}

function startDockIcon({
  app, powerMonitor, render, now = () => new Date(), readTimeZone = macTimeZone,
  onError = error => console.error('CalMind Dock icon:', error),
}) {
  let disposed = false, refreshing = false, displayed, reportedError = false, timer;
  async function currentLabel() {
    const zone = await readTimeZone();
    return dateLabel(now(), zone);
  }

  async function refresh() {
    if (disposed || refreshing) return;
    refreshing = true;
    try {
      const label = await currentLabel();
      const key = label.weekday + label.day;
      if (disposed || key === displayed) return;
      const image = await render(label);
      const latest = await currentLabel();
      if (disposed || key !== latest.weekday + latest.day) return;
      app.dock.setIcon(image);
      displayed = key;
      reportedError = false;
    } catch (error) {
      if (!disposed && !reportedError) onError(error);
      reportedError = true;
    } finally {
      refreshing = false;
    }
  }

  function schedule() {
    // Check on the wall-clock minute, including midnight, and re-align after a clock change.
    timer = setTimeout(() => { void refresh(); schedule(); }, 60_000 - Date.now() % 60_000);
    timer.unref();
  }

  app.on('activate', refresh);
  powerMonitor.on('resume', refresh);
  schedule();
  void refresh();
  return () => {
    disposed = true;
    clearTimeout(timer);
    app.off('activate', refresh);
    powerMonitor.off('resume', refresh);
  };
}

module.exports = { dateLabel, renderDockIcon, startDockIcon };
