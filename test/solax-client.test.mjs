import assert from 'node:assert/strict';
import http from 'node:http';
import { after, test } from 'node:test';

import { SolaxClient, validateHost } from '../.homeybuild/drivers/solax/solax-client.js';

const servers = [];

after(async () => {
  await Promise.all(servers.map((server) => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  })));
});

async function createClient(handler, timeoutMs = 1000) {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const client = new SolaxClient({
    timeoutMs,
    request: (options, callback) => http.request({ ...options, port }, callback),
  });
  return { client, server };
}

function sendJson(response, body, statusCode = 200) {
  response.writeHead(statusCode, { 'content-type': 'application/json' });
  response.end(body);
}

test('reads Data[6] and Data[9], keeps zero and parses numeric strings', async () => {
  const dongle = await createClient((request, response) => {
    assert.equal(request.method, 'GET');
    assert.equal(request.url, '/api/realTimeData.htm');
    sendJson(response, JSON.stringify({ SN: 'TEST-SERIAL', Data: [0, 0, 0, 0, 0, 0, '41.5', 0, '2.75', '36224.5'] }));
  });

  assert.deepEqual(await dongle.client.read('127.0.0.1'), {
    power: 41.5,
    totalEnergyKwh: 36224.5,
    serialNumber: 'TEST-SERIAL',
  });

  const zeroDongle = await createClient((_request, response) => {
    sendJson(response, JSON.stringify({ Data: [0, 0, 0, 0, 0, 0, 0] }));
  });
  assert.deepEqual(await zeroDongle.client.read('127.0.0.1'), { power: 0 });

  const dataWithoutTotalEnergyDongle = await createClient((_request, response) => {
    sendJson(response, JSON.stringify({ Data: [0, 0, 0, 0, 0, 0, 0, 0, 0] }));
  });
  assert.deepEqual(await dataWithoutTotalEnergyDongle.client.read('127.0.0.1'), { power: 0 });

  const zeroTotalEnergyDongle = await createClient((_request, response) => {
    sendJson(response, JSON.stringify({ Data: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }));
  });
  assert.deepEqual(await zeroTotalEnergyDongle.client.read('127.0.0.1'), {
    power: 0,
    totalEnergyKwh: 0,
  });
});

test('reads Data[6] from dongle responses with empty Data entries', async () => {
  const body = '{"method":"uploadsn","version":"Solax_SI_CH_2nd_20160912_DE02",'
    + '"type":"AL_SI","SN":"TEST-SERIAL","Data":[0.2,0.1,399.6,199.1,0.9,229.9,110,20,0.1,36224.0,0,98,38,,,,,,,,,,,,,,,,,,,,,,,,,,,,,0.00,0.00,,,,,,,,49.97,,,0.0,0.0,0,0.00,0,0,0,0.00,0,8,0,0,0.00,0,8],"Status":"2"}';
  const dongle = await createClient((_request, response) => response.end(body));

  assert.deepEqual(await dongle.client.read('127.0.0.1'), {
    power: 110,
    totalEnergyKwh: 36224,
    serialNumber: 'TEST-SERIAL',
  });
});

test('ignores Data[8] and reads valid Data[9] independently', async (t) => {
  const cases = [
    ['numeric day energy', 2.75],
    ['null day energy', null],
    ['empty day energy', ''],
    ['non-finite day energy', 'Infinity'],
    ['negative day energy', -0.1],
  ];

  for (const [name, dailyEnergy] of cases) {
    await t.test(name, async () => {
      const dongle = await createClient((_request, response) => {
        sendJson(response, JSON.stringify({ Data: [0, 0, 0, 0, 0, 0, 41, 0, dailyEnergy, 36224.5] }));
      });
      assert.deepEqual(await dongle.client.read('127.0.0.1'), { power: 41, totalEnergyKwh: 36224.5 });
    });
  }
});

test('ignores invalid Data[9] without losing valid power readings', async (t) => {
  const cases = [
    ['missing total energy', [0, 0, 0, 0, 0, 0, 41, 0, 1.5]],
    ['null total energy', [0, 0, 0, 0, 0, 0, 41, 0, 1.5, null]],
    ['empty total energy', [0, 0, 0, 0, 0, 0, 41, 0, 1.5, '']],
    ['non-finite total energy', [0, 0, 0, 0, 0, 0, 41, 0, 1.5, 'Infinity']],
    ['negative total energy', [0, 0, 0, 0, 0, 0, 41, 0, 1.5, -0.1]],
  ];

  for (const [name, data] of cases) {
    await t.test(name, async () => {
      const dongle = await createClient((_request, response) => {
        sendJson(response, JSON.stringify({ Data: data }));
      });
      assert.deepEqual(await dongle.client.read('127.0.0.1'), {
        power: 41,
      });
    });
  }
});

test('preserves empty Data positions around strings and rejects a missing Data[6]', async () => {
  const dongle = await createClient((_request, response) => {
    response.end('{"Data":["text, ] [ \\"quoted\\"",,2,3,4,5,41,,8]}');
  });
  assert.deepEqual(await dongle.client.read('127.0.0.1'), { power: 41 });

  const nested = await createClient((_request, response) => {
    response.end('{"Data":[{"values":[1,2,"]"]},,2,3,4,5,41]}');
  });
  assert.deepEqual(await nested.client.read('127.0.0.1'), { power: 41 });

  const missingPower = await createClient((_request, response) => {
    response.end('{"Data":[1,2,3,4,5,6,,8]}');
  });
  await assert.rejects(missingPower.client.read('127.0.0.1'));
});

test('rejects invalid local hosts before making a request', () => {
  for (const host of ['https://192.168.1.2', '192.168.1.2:80', 'dongle.local', '8.8.8.8', '0.0.0.0']) {
    assert.throws(() => validateHost(host));
  }
  assert.doesNotThrow(() => validateHost('192.168.1.2'));
  assert.doesNotThrow(() => validateHost('127.0.0.1'));
});

test('rejects HTTP errors, malformed payloads and invalid production values', async (t) => {
  const cases = [
    ['HTTP error', (_request, response) => sendJson(response, '{}', 503)],
    ['redirect response', (_request, response) => {
      response.writeHead(302, { location: 'http://example.invalid/' });
      response.end();
    }],
    ['invalid JSON', (_request, response) => response.end('{')],
    ['invalid JSON outside Data', (_request, response) => response.end('{"broken":,"Data":[0,0,0,0,0,0,41,,]}')],
    ['missing Data', (_request, response) => sendJson(response, JSON.stringify({ Status: '2' }))],
    ['short Data array', (_request, response) => sendJson(response, JSON.stringify({ Data: [1, 2, 3] }))],
    ['null production', (_request, response) => sendJson(response, JSON.stringify({ Data: [0, 0, 0, 0, 0, 0, null] }))],
    ['empty production', (_request, response) => sendJson(response, JSON.stringify({ Data: [0, 0, 0, 0, 0, 0, ''] }))],
    ['non-finite production', (_request, response) => sendJson(response, JSON.stringify({ Data: [0, 0, 0, 0, 0, 0, 'Infinity'] }))],
    ['overflowed production', (_request, response) => response.end('{"Data":[0,0,0,0,0,0,1e400]}')],
    ['negative production', (_request, response) => sendJson(response, JSON.stringify({ Data: [0, 0, 0, 0, 0, 0, -1] }))],
  ];

  for (const [name, handler] of cases) {
    await t.test(name, async () => {
      const dongle = await createClient(handler);
      await assert.rejects(dongle.client.read('127.0.0.1'));
    });
  }
});

test('reports unreachable dongles and request timeouts', async () => {
  const unreachable = await createClient((_request, response) => response.end('{}'));
  await new Promise((resolve) => unreachable.server.close(resolve));
  await assert.rejects(unreachable.client.read('127.0.0.1'));

  const slow = await createClient((_request, _response) => {}, 20);
  await assert.rejects(slow.client.read('127.0.0.1'), /timed out/i);
});

test('cancels an in-flight request when its signal is aborted', async () => {
  const slow = await createClient((_request, _response) => {}, 1000);
  const controller = new AbortController();
  const pendingRead = slow.client.read('127.0.0.1', controller.signal);
  controller.abort();

  await assert.rejects(pendingRead, /cancelled/i);
});