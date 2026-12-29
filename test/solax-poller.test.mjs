import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SolaxPoller } from '../.homeybuild/drivers/solax/solax-poller.js';

function createScheduler() {
  const timers = new Map();
  let nextId = 0;

  return {
    setTimeout(callback, delay) {
      const id = ++nextId;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    async runNext() {
      const [id, timer] = timers.entries().next().value ?? [];
      assert.ok(timer, 'expected a scheduled poll');
      timers.delete(id);
      timer.callback();
      await flushPromises();
    },
    get size() {
      return timers.size;
    },
    get nextDelay() {
      return timers.values().next().value?.delay;
    },
  };
}

async function flushPromises() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

function createPoller(overrides = {}) {
  const scheduler = createScheduler();
  const powers = [];
  const totalEnergies = [];
  let availableCount = 0;
  let unavailableCount = 0;
  const poller = new SolaxPoller({
    read: async () => ({ power: 12 }),
    setPower: async (power) => powers.push(power),
    setTotalEnergy: async (energyKwh) => totalEnergies.push(energyKwh),
    setAvailable: async () => { availableCount += 1; },
    setUnavailable: async () => { unavailableCount += 1; },
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    ...overrides,
  });
  return {
    poller,
    scheduler,
    powers,
    totalEnergies,
    get availableCount() { return availableCount; },
    get unavailableCount() { return unavailableCount; },
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

test('reads immediately, publishes valid zero and schedules only after completion', async () => {
  let readCount = 0;
  const harness = createPoller({
    read: async () => ({ power: readCount++ === 0 ? 0 : 25 }),
  });

  await harness.poller.start('192.168.1.2', 1);
  assert.deepEqual(harness.powers, [0]);
  assert.equal(harness.availableCount, 1);
  assert.equal(harness.scheduler.size, 1);
  assert.equal(harness.scheduler.nextDelay, 1000);

  await harness.scheduler.runNext();
  assert.deepEqual(harness.powers, [0, 25]);
  await harness.poller.stop();
  assert.equal(harness.scheduler.size, 0);
});

test('does not overlap requests or publish an old result after reconfiguration', async () => {
  const reads = [];
  const harness = createPoller({
    read: (host, signal) => {
      const result = deferred();
      reads.push({ host, signal, ...result });
      return result.promise;
    },
  });

  const initialStart = harness.poller.start('192.168.1.2', 1);
  await flushPromises();
  assert.equal(reads.length, 1);
  assert.equal(harness.scheduler.size, 0);

  const reconfiguration = harness.poller.reconfigure('192.168.1.3', 2);
  await flushPromises();
  assert.equal(reads.length, 1);
  assert.equal(reads[0].signal.aborted, true);

  reads[0].resolve({ power: 99, totalEnergyKwh: 99 });
  await flushPromises();
  assert.equal(reads.length, 2);
  assert.equal(reads[1].host, '192.168.1.3');
  assert.deepEqual(harness.powers, []);

  reads[1].resolve({ power: 31, totalEnergyKwh: 2.4 });
  await Promise.all([initialStart, reconfiguration]);
  assert.deepEqual(harness.powers, [31]);
  assert.deepEqual(harness.totalEnergies, [2.4]);
  assert.equal(harness.scheduler.nextDelay, 2000);
  await harness.poller.stop();
});

test('publishes the lifetime total directly, including zero and an inverter reset', async () => {
  const readings = [
    { power: 12, totalEnergyKwh: 0 },
    { power: 12, totalEnergyKwh: 125.6 },
    { power: 12, totalEnergyKwh: 0 },
  ];
  const harness = createPoller({
    read: async () => readings.shift(),
  });

  await harness.poller.start('192.168.1.2', 1);
  await harness.scheduler.runNext();
  await harness.scheduler.runNext();

  assert.deepEqual(harness.totalEnergies, [0, 125.6, 0]);
  await harness.poller.stop();
});

test('ignores invalid or absent lifetime totals', async () => {
  const readings = [
    { power: 12, totalEnergyKwh: -1 },
    { power: 12, totalEnergyKwh: Number.NaN },
    { power: 12 },
    { power: 12, totalEnergyKwh: 4.5 },
  ];
  const harness = createPoller({
    read: async () => readings.shift(),
  });

  await harness.poller.start('192.168.1.2', 1);
  for (let index = 0; index < 3; index += 1) {
    await harness.scheduler.runNext();
  }

  assert.deepEqual(harness.totalEnergies, [4.5]);
  await harness.poller.stop();
});

test('ignores legacy day-energy properties while publishing the lifetime total', async () => {
  const readings = [
    { power: 12, dailyEnergyKwh: 0, totalEnergyKwh: 0 },
    { power: 12, dailyEnergyKwh: -1, totalEnergyKwh: 1.5 },
    { power: 12, dailyEnergyKwh: Number.NaN, totalEnergyKwh: 2.5 },
  ];
  const harness = createPoller({
    read: async () => readings.shift(),
  });

  await harness.poller.start('192.168.1.2', 1);
  for (let index = 0; index < 2; index += 1) {
    await harness.scheduler.runNext();
  }

  assert.deepEqual(harness.totalEnergies, [0, 1.5, 2.5]);
  assert.equal(harness.availableCount, 3);
  assert.equal(harness.unavailableCount, 0);
  await harness.poller.stop();
});

test('marks failures unavailable without publishing, then recovers on success', async () => {
  let readCount = 0;
  const harness = createPoller({
    read: async () => {
      readCount += 1;
      if (readCount === 1) {
        throw new Error('transport failed');
      }
      return { power: 0 };
    },
  });

  await harness.poller.start('192.168.1.2', 1);
  assert.equal(harness.unavailableCount, 1);
  assert.deepEqual(harness.powers, []);
  assert.equal(harness.availableCount, 0);

  await harness.scheduler.runNext();
  assert.deepEqual(harness.powers, [0]);
  assert.equal(harness.availableCount, 1);
  assert.equal(harness.unavailableCount, 1);
  await harness.poller.stop();
});

test('stops timers and aborts an in-flight request when disposed', async () => {
  let requestSignal;
  const harness = createPoller({
    read: (_host, signal) => {
      requestSignal = signal;
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('cancelled')));
      });
    },
  });

  const starting = harness.poller.start('192.168.1.2', 1);
  await flushPromises();
  assert.ok(requestSignal);

  await harness.poller.stop();
  await starting;
  assert.equal(requestSignal.aborted, true);
  assert.equal(harness.scheduler.size, 0);
  assert.deepEqual(harness.powers, []);
  assert.equal(harness.unavailableCount, 0);
});

test('rejects invalid intervals and hosts before polling', async () => {
  let requested = false;
  const harness = createPoller({
    read: async () => {
      requested = true;
      return { power: 0 };
    },
  });

  await assert.rejects(harness.poller.start('192.168.1.2', 0));
  await assert.rejects(harness.poller.start('8.8.8.8', 30));
  assert.equal(requested, false);
  assert.equal(harness.scheduler.size, 0);
});

test('starts polling after an invalid initial configuration is corrected', async () => {
  const harness = createPoller();

  await assert.rejects(harness.poller.start('192.168.1.2', 0));
  await harness.poller.reconfigure('192.168.1.2', 30);

  assert.deepEqual(harness.powers, [12]);
  assert.equal(harness.scheduler.size, 1);
  await harness.poller.stop();
});