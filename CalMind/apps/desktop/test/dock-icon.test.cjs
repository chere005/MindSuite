'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { setImmediate: finishRender } = require('node:timers/promises');
const { dateLabel, startDockIcon } = require('../dock-icon.cjs');

const friday = { weekday: 'FRI', day: '4' };
const saturday = { weekday: 'SAT', day: '5' };

function fixture(render = async ({ weekday, day }) => `${weekday} ${day}`) {
  const app = new EventEmitter();
  const powerMonitor = new EventEmitter();
  const clock = { instant: '2026-12-05T05:59:00Z', timeZone: 'America/Chicago' };
  const rendered = [];
  const icons = [];
  const errors = [];
  app.dock = { setIcon: image => icons.push(image) };
  const stop = startDockIcon({
    app,
    powerMonitor,
    render: async label => {
      rendered.push(label);
      return render(label);
    },
    now: () => new Date(clock.instant),
    readTimeZone: () => clock.timeZone,
    onError: error => errors.push(error),
  });
  return { app, powerMonitor, clock, rendered, icons, errors, stop };
}

test('the Dock label uses the weekday and day from the current timezone', () => {
  const instant = new Date('2026-12-05T06:01:00Z');
  assert.deepEqual(dateLabel(instant, 'America/Chicago'), saturday);
  assert.deepEqual(dateLabel(instant, 'America/Los_Angeles'), friday);
});

test('the Dock draws on launch and updates on resume or activation when the local date changes', async t => {
  const { app, powerMonitor, clock, rendered, icons, errors, stop } = fixture();
  t.after(stop);
  await finishRender();
  assert.deepEqual(icons, ['FRI 4']);

  app.emit('activate');
  powerMonitor.emit('resume');
  await finishRender();
  assert.deepEqual(rendered, [friday]);
  assert.deepEqual(icons, ['FRI 4']);

  clock.instant = '2026-12-05T06:01:00Z';
  powerMonitor.emit('resume');
  await finishRender();
  assert.deepEqual(icons, ['FRI 4', 'SAT 5']);

  clock.timeZone = 'America/Los_Angeles';
  app.emit('activate');
  await finishRender();
  assert.deepEqual(rendered, [friday, saturday, friday]);
  assert.deepEqual(icons, ['FRI 4', 'SAT 5', 'FRI 4']);
  assert.deepEqual(errors, []);
});

test('the Dock refreshes at local midnight without window activity', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date('2026-12-05T05:59:59.500Z') });
  const { clock, icons, stop } = fixture();
  t.after(stop);
  await finishRender();

  t.mock.timers.tick(499);
  assert.deepEqual(icons, ['FRI 4']);
  clock.instant = '2026-12-05T06:00:00Z';
  t.mock.timers.tick(1);
  await finishRender();
  assert.deepEqual(icons, ['FRI 4', 'SAT 5']);
});

test('stopping the Dock icon discards an image still rendering and removes event listeners', async () => {
  const pending = Promise.withResolvers();
  const { app, powerMonitor, clock, rendered, icons, errors, stop } = fixture(() => pending.promise);
  await finishRender();
  stop();
  pending.resolve('FRI 4');

  clock.instant = '2026-12-05T06:01:00Z';
  app.emit('activate');
  powerMonitor.emit('resume');
  await finishRender();
  assert.deepEqual(rendered, [friday]);
  assert.deepEqual(icons, []);
  assert.deepEqual(errors, []);
  assert.equal(app.listenerCount('activate'), 0);
  assert.equal(powerMonitor.listenerCount('resume'), 0);
});
