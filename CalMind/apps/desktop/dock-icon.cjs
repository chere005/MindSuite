'use strict';

const { readFile, readlink } = require('node:fs/promises');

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

/** Runs in an isolated Chromium page so the date can use the system font without a bundled font or a native helper. */
function paintDockIcon({ logo, weekday, day }) {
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
  ctx.fillStyle = gradient(0, ['#63726a', '#2d3832', '#121915']);
  ctx.fill(edge);
  const face = new Path2D();
  face.addPath(edge, new DOMMatrix().translate(50, 49).scale(0.983).translate(-50, -49));
  ctx.clip(face);
  ctx.fillStyle = gradient(35, ['#303b36', '#202925', '#141c18']);
  ctx.fillRect(0, 0, 100, 100);
  const strip = ctx.createLinearGradient(0, 56, 24, 92);
  strip.addColorStop(0, '#2c5948');
  strip.addColorStop(1, '#173b2d');
  ctx.fillStyle = strip;
  ctx.fillRect(0, 56, 100, 36);
  ctx.fillStyle = '#3b7059';
  ctx.fillRect(0, 56, 100, 0.6);

  const mark = new DOMParser().parseFromString(logo, 'image/svg+xml').querySelector('path');
  ctx.save();
  // Fit the visible CM stroke from the canonical 96-unit artwork into the upper field.
  ctx.translate(18.73, 1.46);
  ctx.scale(0.634, 0.634);
  ctx.strokeStyle = '#49dda8';
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.lineWidth = Number(mark.getAttribute('stroke-width'));
  ctx.stroke(new Path2D(mark.getAttribute('d')));
  ctx.restore();

  const segments = [
    { value: weekday, font: '765 23.5px system-ui', stretch: 0.79, color: '#d4f7e7' },
    { value: day, font: '795 27px system-ui', stretch: 0.85, color: '#f2fff8' },
  ].map(segment => {
    ctx.font = segment.font;
    const { actualBoundingBoxLeft, actualBoundingBoxRight, actualBoundingBoxDescent } = ctx.measureText(segment.value);
    return {
      ...segment, offset: actualBoundingBoxLeft, descent: actualBoundingBoxDescent,
      width: (actualBoundingBoxLeft + actualBoundingBoxRight) * segment.stretch,
    };
  });
  const gap = 5.5;
  const textWidth = segments[0].width + segments[1].width;
  const fit = Math.min(1, (74 - gap) / textWidth);
  let left = 50 - (textWidth * fit + gap) / 2;
  for (const segment of segments) {
    ctx.save();
    ctx.translate(left, 83);
    ctx.scale(segment.stretch * fit, 1);
    ctx.font = segment.font;
    ctx.fillStyle = segment.color;
    ctx.fillText(segment.value, segment.offset, -segment.descent);
    ctx.restore();
    left += segment.width * fit + gap;
  }
  return canvas.toDataURL('image/png');
}

async function renderDockIcon(label, { logoPath, nativeImage, WebContentsView }) {
  const logo = await readFile(logoPath, 'utf8');
  const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } });
  const contents = view.webContents;
  try {
    await contents.loadURL('data:text/html,<meta http-equiv="Content-Security-Policy" content="default-src %27none%27">');
    const png = await contents.executeJavaScript(`(${paintDockIcon})(${JSON.stringify({ ...label, logo })})`);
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
