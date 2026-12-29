import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';

import {
  APP_POLL_INTERVAL_SETTING,
  createAppPollInterval,
  PollIntervalError,
  resolvePollInterval,
} from '../.homeybuild/drivers/solax/settings.js';

class SettingsStore extends EventEmitter {
  values = new Map();

  get(key) {
    return this.values.get(key) ?? null;
  }

  set(key, value) {
    this.values.set(key, value);
    this.emit('set', key);
  }

  unset(key) {
    this.values.delete(key);
    this.emit('unset', key);
  }
}

test('uses saved app interval before device interval and falls back when app setting is unset', () => {
  assert.equal(resolvePollInterval(null, 45), 45);
  assert.equal(resolvePollInterval(undefined, 60), 60);
  assert.equal(resolvePollInterval(12, 45), 12);
});

test('rejects invalid global and per-device polling intervals', () => {
  for (const value of [0, 3601, 1.5, '30']) {
    assert.throws(() => resolvePollInterval(value, 30), PollIntervalError);
    assert.throws(() => resolvePollInterval(null, value), PollIntervalError);
  }
});

test('applies app setting changes and reset, ignores invalid values, and removes listeners', () => {
  const settings = new SettingsStore();
  settings.set(APP_POLL_INTERVAL_SETTING, 60);
  const appliedIntervals = [];
  const interval = createAppPollInterval(settings, (value) => appliedIntervals.push(value));

  assert.equal(interval.start(), 60);
  settings.set('unrelated_setting', 10);
  settings.set(APP_POLL_INTERVAL_SETTING, 0);
  assert.equal(interval.get(), 60);

  settings.set(APP_POLL_INTERVAL_SETTING, 15);
  assert.equal(interval.get(), 15);
  settings.unset(APP_POLL_INTERVAL_SETTING);
  assert.equal(interval.get(), undefined);
  assert.deepEqual(appliedIntervals, [15, undefined]);

  interval.stop();
  settings.set(APP_POLL_INTERVAL_SETTING, 30);
  assert.equal(interval.get(), undefined);
  assert.equal(settings.listenerCount('set'), 0);
  assert.equal(settings.listenerCount('unset'), 0);
});

test('updates each device subscriber and removes listeners independently', () => {
  const settings = new SettingsStore();
  const firstDeviceIntervals = [];
  const secondDeviceIntervals = [];
  const firstDevice = createAppPollInterval(settings, (value) => firstDeviceIntervals.push(value));
  const secondDevice = createAppPollInterval(settings, (value) => secondDeviceIntervals.push(value));

  firstDevice.start();
  secondDevice.start();
  settings.set(APP_POLL_INTERVAL_SETTING, 90);
  assert.deepEqual(firstDeviceIntervals, [90]);
  assert.deepEqual(secondDeviceIntervals, [90]);

  firstDevice.stop();
  settings.set(APP_POLL_INTERVAL_SETTING, 20);
  assert.deepEqual(firstDeviceIntervals, [90]);
  assert.deepEqual(secondDeviceIntervals, [90, 20]);
  secondDevice.stop();
  assert.equal(settings.listenerCount('set'), 0);
  assert.equal(settings.listenerCount('unset'), 0);
});

test('app settings page exposes a bounded seconds input and saves it centrally', async () => {
  const html = await readFile(new URL('../settings/index.html', import.meta.url), 'utf8');

  assert.match(html, /type="number" min="1" max="3600" step="1"/);
  assert.match(html, /Homey\.get\('poll_interval'/);
  assert.match(html, /Homey\.set\('poll_interval', interval/);
  assert.match(html, /Homey\.ready\(\)/);
  assert.match(html, /Number\.isInteger\(interval\)/);
});