import assert from 'node:assert/strict';
import { test } from 'node:test';

import { removeLegacyDailyEnergyCapability } from '../.homeybuild/drivers/solax/solax-capability-migration.js';

test('removes the legacy daily-energy capability from an existing device', async () => {
  const removedCapabilities = [];

  await removeLegacyDailyEnergyCapability({
    hasCapability: (capabilityId) => capabilityId === 'measure_energy_today',
    removeCapability: async (capabilityId) => removedCapabilities.push(capabilityId),
  });

  assert.deepEqual(removedCapabilities, ['measure_energy_today']);
});

test('leaves devices without the legacy daily-energy capability unchanged', async () => {
  const removedCapabilities = [];

  await removeLegacyDailyEnergyCapability({
    hasCapability: () => false,
    removeCapability: async (capabilityId) => removedCapabilities.push(capabilityId),
  });

  assert.deepEqual(removedCapabilities, []);
});