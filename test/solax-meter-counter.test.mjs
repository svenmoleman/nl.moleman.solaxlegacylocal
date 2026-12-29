import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SolaxMeterCounter } from '../.homeybuild/drivers/solax/solax-meter-counter.js';

function createCounter({ state, meterPower, setState, setMeterPower, warn } = {}) {
  let storedState = state;
  let currentMeterPower = meterPower;
  const events = [];
  const meterValues = [];
  const warnings = [];
  const counter = new SolaxMeterCounter({
    getState: () => storedState,
    setState: async (nextState) => {
      events.push('store');
      await setState?.(nextState);
      storedState = { ...nextState };
    },
    getMeterPower: () => currentMeterPower,
    setMeterPower: async (value) => {
      events.push('meter');
      await setMeterPower?.(value);
      currentMeterPower = value;
      meterValues.push(value);
    },
    warn: () => {
      warnings.push(true);
      warn?.();
    },
  });

  return {
    counter,
    events,
    meterValues,
    warnings,
    get state() { return storedState; },
    get currentMeterPower() { return currentMeterPower; },
  };
}

test('seeds Homey meter_power from Data[9] and stores state before publishing', async () => {
  const harness = createCounter();

  await harness.counter.update(5.2);

  assert.deepEqual(harness.state, {
    lastRawKwh: 5.2,
    offsetKwh: 0,
    totalKwh: 5.2,
  });
  assert.deepEqual(harness.events, ['store', 'meter']);
  assert.deepEqual(harness.meterValues, [5.2]);
});

test('tracks increasing lifetime values without adding an offset', async () => {
  const harness = createCounter();

  await harness.counter.update(5.2);
  await harness.counter.update(5.9);

  assert.equal(harness.state.offsetKwh, 0);
  assert.equal(harness.state.totalKwh, 5.9);
  assert.deepEqual(harness.meterValues, [5.2, 5.9]);
});

test('preserves a monotonic Homey total across an inverter reset and resumes tracking', async () => {
  const harness = createCounter();

  await harness.counter.update(123.4);
  await harness.counter.update(123.9);
  await harness.counter.update(0.1);
  await harness.counter.update(0.4);

  assert.ok(Math.abs(harness.state.offsetKwh - 123.8) < 1e-9);
  assert.ok(Math.abs(harness.state.totalKwh - 124.2) < 1e-9);
  assert.deepEqual(harness.meterValues.slice(0, 3), [123.4, 123.9, 123.9]);
  assert.ok(Math.abs(harness.meterValues[3] - 124.2) < 1e-9);
  assert.equal(harness.warnings.length, 1);
});

test('restores persisted state without counting the same raw reading twice', async () => {
  const firstProcess = createCounter();
  await firstProcess.counter.update(4);
  await firstProcess.counter.update(5);

  const restored = createCounter({ state: firstProcess.state, meterPower: 5 });
  await restored.counter.update(5);

  assert.equal(restored.state.totalKwh, 5);
  assert.deepEqual(restored.meterValues, [5]);
  assert.deepEqual(restored.events, ['meter']);
});

test('preserves an existing Homey total when the first raw value is lower', async () => {
  const harness = createCounter({ meterPower: 85 });

  await harness.counter.update(3);
  await harness.counter.update(4);

  assert.equal(harness.state.offsetKwh, 82);
  assert.equal(harness.state.totalKwh, 86);
  assert.deepEqual(harness.meterValues, [85, 86]);
});

test('does not publish a value if persisting counter state fails', async () => {
  const harness = createCounter({
    setState: async () => { throw new Error('store failed'); },
  });

  await assert.rejects(harness.counter.update(1), /store failed/);
  assert.deepEqual(harness.events, ['store']);
  assert.deepEqual(harness.meterValues, []);
});

test('retries meter publication after failure without double-counting', async () => {
  let shouldFail = true;
  const harness = createCounter({
    setMeterPower: async () => {
      if (shouldFail) {
        shouldFail = false;
        throw new Error('publish failed');
      }
    },
  });

  await assert.rejects(harness.counter.update(1.2), /publish failed/);
  await harness.counter.update(1.2);

  assert.equal(harness.state.totalKwh, 1.2);
  assert.deepEqual(harness.events, ['store', 'meter', 'meter']);
  assert.deepEqual(harness.meterValues, [1.2]);
});

test('rejects invalid raw totals before reading or mutating persisted state', async () => {
  const harness = createCounter();

  await assert.rejects(harness.counter.update(Number.NaN), /non-negative finite number/);
  await assert.rejects(harness.counter.update(-1), /non-negative finite number/);
  assert.equal(harness.state, undefined);
  assert.deepEqual(harness.events, []);
});