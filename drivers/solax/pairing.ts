import { createHash } from 'node:crypto';
// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import { validateHost, type SolaxClient, type SolaxReading } from './solax-client.js';
// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import { DEFAULT_POLL_INTERVAL_SECONDS } from './settings.js';

export type PairingErrorCode = 'invalid_host' | 'connection_failed';

export class PairingError extends Error {

  public readonly code: PairingErrorCode;

  public constructor(code: PairingErrorCode) {
    super(code);
    this.code = code;
  }

}

export interface PairedDevice {
  name: string;
  data: { id: string };
  settings: {
    host: string;
    poll_interval: number;
  };
}

function createDeviceId(host: string, serialNumber?: string): string {
  if (typeof serialNumber === 'string' && serialNumber.trim().length > 0) {
    const serialHash = createHash('sha256').update(serialNumber.trim()).digest('hex');
    return `serial-${serialHash}`;
  }

  return `ip-${host}`;
}

export async function createPairingDevice(
  host: unknown,
  client: Pick<SolaxClient, 'read'>,
  name: string,
): Promise<PairedDevice> {
  if (typeof host !== 'string') {
    throw new PairingError('invalid_host');
  }

  try {
    validateHost(host);
  } catch (error) {
    if (error instanceof Error) {
      throw new PairingError('invalid_host');
    }
    throw error;
  }

  let reading: SolaxReading;
  try {
    reading = await client.read(host);
  } catch (error) {
    if (error instanceof Error) {
      throw new PairingError('connection_failed');
    }
    throw error;
  }

  return {
    name,
    data: { id: createDeviceId(host, reading.serialNumber) },
    settings: {
      host,
      poll_interval: DEFAULT_POLL_INTERVAL_SECONDS,
    },
  };
}
