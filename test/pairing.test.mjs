import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';

import { createPairingDevice, PairingError } from '../.homeybuild/drivers/solax/pairing.js';
import { SolaxClient } from '../.homeybuild/drivers/solax/solax-client.js';

test('rejects invalid pairing hosts before trying the dongle', async () => {
  let requested = false;
  await assert.rejects(
    createPairingDevice('https://192.168.1.2', {
      read: async () => {
        requested = true;
        return { power: 0 };
      },
    }, 'SolaX'),
    (error) => error instanceof PairingError && error.code === 'invalid_host',
  );
  assert.equal(requested, false);
});

test('reports pairing connection failures without exposing dongle response details', async () => {
  await assert.rejects(
    createPairingDevice('192.168.1.2', {
      read: async () => { throw new Error('private response details'); },
    }, 'SolaX'),
    (error) => error instanceof PairingError
      && error.code === 'connection_failed'
      && !error.message.includes('private response details'),
  );
});

test('pairs successfully with a dongle response containing empty Data entries', async () => {
  const body = '{"SN":"TEST-SERIAL","Data":[0,0,0,0,0,0,110,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,]}';
  const server = http.createServer((_request, response) => response.end(body));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const client = new SolaxClient({
    request: (options, callback) => http.request({ ...options, port }, callback),
  });

  try {
    const pairedDevice = await createPairingDevice('127.0.0.1', client, 'SolaX');
    assert.equal(pairedDevice.name, 'SolaX');
    assert.match(pairedDevice.data.id, /^serial-[a-f0-9]{64}$/);
    assert.deepEqual(pairedDevice.settings, { host: '127.0.0.1', poll_interval: 30 });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('uses a hashed serial identity when available and falls back to the initial IP', async () => {
  const serialNumber = 'FULL-SERIAL-123456';
  const client = { read: async () => ({ power: 0, serialNumber }) };
  const firstDevice = await createPairingDevice('192.168.1.2', client, 'SolaX');
  const movedDevice = await createPairingDevice('192.168.1.3', client, 'SolaX');

  assert.equal(firstDevice.data.id, movedDevice.data.id);
  assert.match(firstDevice.data.id, /^serial-[a-f0-9]{64}$/);
  assert.equal(firstDevice.data.id.includes(serialNumber), false);
  assert.deepEqual(firstDevice.settings, { host: '192.168.1.2', poll_interval: 30 });

  const fallbackDevice = await createPairingDevice('192.168.1.4', {
    read: async () => ({ power: 1 }),
  }, 'SolaX');
  assert.equal(fallbackDevice.data.id, 'ip-192.168.1.4');
});