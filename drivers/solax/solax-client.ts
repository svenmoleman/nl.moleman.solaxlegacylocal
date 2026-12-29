import http from 'node:http';
import net from 'node:net';

const ENDPOINT = '/api/realTimeData.htm';
const DEFAULT_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 30000;
const MAX_RESPONSE_BYTES = 65536;

export interface SolaxReading {
  power: number;
  totalEnergyKwh?: number;
  serialNumber?: string;
}

export interface SolaxClientOptions {
  timeoutMs?: number;
  request?: typeof http.request;
}

export function validateHost(host: unknown): asserts host is string {
  if (typeof host !== 'string' || host.length === 0 || net.isIPv4(host) === false) {
    throw new Error('Enter a valid local IPv4 address');
  }

  const [first, second] = host.split('.').map(Number);
  const isPrivate = first === 10
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168)
    || first === 127
    || (first === 169 && second === 254);

  if (!isPrivate) {
    throw new Error('Enter a valid local IPv4 address');
  }
}

function parseNumericValue(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }

  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmedValue = value.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmedValue)) {
    return undefined;
  }

  const parsedValue = Number(trimmedValue);
  return Number.isFinite(parsedValue) ? parsedValue : undefined;
}

function skipWhitespace(body: string, start: number): number {
  let index = start;
  while (body[index] === ' ' || body[index] === '\t' || body[index] === '\n' || body[index] === '\r') {
    index += 1;
  }
  return index;
}

function findStringEnd(body: string, start: number): number | undefined {
  for (let index = start + 1; index < body.length; index += 1) {
    if (body[index] === '\\') {
      index += 1;
    } else if (body[index] === '"') {
      return index + 1;
    }
  }
  return undefined;
}

function findContainerEnd(body: string, start: number): number | undefined {
  const expectedClosers: string[] = [];

  for (let index = start; index < body.length; index += 1) {
    const character = body[index];
    if (character === '"') {
      const stringEnd = findStringEnd(body, index);
      if (stringEnd === undefined) {
        return undefined;
      }
      index = stringEnd - 1;
    } else if (character === '{' || character === '[') {
      expectedClosers.push(character === '{' ? '}' : ']');
    } else if (character === '}' || character === ']') {
      if (expectedClosers.pop() !== character) {
        return undefined;
      }
      if (expectedClosers.length === 0) {
        return index + 1;
      }
    }
  }

  return undefined;
}

function skipJsonValue(body: string, start: number): number | undefined {
  if (body[start] === '"') {
    return findStringEnd(body, start);
  }
  if (body[start] === '{' || body[start] === '[') {
    return findContainerEnd(body, start);
  }

  let index = start;
  while (index < body.length && body[index] !== ',' && body[index] !== '}') {
    index += 1;
  }
  return index > start ? index : undefined;
}

function findDataArray(body: string): { start: number; end: number } | undefined {
  let index = skipWhitespace(body, 0);
  if (body[index] !== '{') {
    return undefined;
  }

  index = skipWhitespace(body, index + 1);
  while (index < body.length && body[index] !== '}') {
    if (body[index] !== '"') {
      return undefined;
    }
    const keyEnd = findStringEnd(body, index);
    if (keyEnd === undefined) {
      return undefined;
    }

    let key: unknown;
    try {
      key = JSON.parse(body.slice(index, keyEnd));
    } catch (error) {
      if (error instanceof SyntaxError) {
        return undefined;
      }
      throw error;
    }

    index = skipWhitespace(body, keyEnd);
    if (body[index] !== ':') {
      return undefined;
    }
    const valueStart = skipWhitespace(body, index + 1);
    if (key === 'Data' && body[valueStart] === '[') {
      const end = findContainerEnd(body, valueStart);
      return end === undefined ? undefined : { start: valueStart, end };
    }

    const valueEnd = skipJsonValue(body, valueStart);
    if (valueEnd === undefined) {
      return undefined;
    }
    index = skipWhitespace(body, valueEnd);
    if (body[index] === ',') {
      index = skipWhitespace(body, index + 1);
    } else if (body[index] !== '}') {
      return undefined;
    }
  }

  return undefined;
}

function normalizeEmptyDataEntries(body: string): string | undefined {
  const dataArray = findDataArray(body);
  if (!dataArray) {
    return undefined;
  }

  const { start, end } = dataArray;
  if (body.slice(start + 1, end - 1).trim().length === 0) {
    return undefined;
  }

  const entries: string[] = [];
  let entryStart = start + 1;
  for (let index = entryStart; index < end - 1; index += 1) {
    const character = body[index];
    if (character === '"') {
      const stringEnd = findStringEnd(body, index);
      if (stringEnd === undefined) {
        return undefined;
      }
      index = stringEnd - 1;
    } else if (character === '{' || character === '[') {
      const containerEnd = findContainerEnd(body, index);
      if (containerEnd === undefined) {
        return undefined;
      }
      index = containerEnd - 1;
    } else if (character === ',') {
      entries.push(body.slice(entryStart, index));
      entryStart = index + 1;
    }
  }
  entries.push(body.slice(entryStart, end - 1));

  if (!entries.some((entry) => entry.trim().length === 0)) {
    return undefined;
  }

  const normalizedArray = `[${entries.map((entry) => (entry.trim().length === 0 ? 'null' : entry)).join(',')}]`;
  return `${body.slice(0, start)}${normalizedArray}${body.slice(end)}`;
}

function parseResponse(body: string): SolaxReading {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch (error) {
    const normalizedBody = normalizeEmptyDataEntries(body);
    if (normalizedBody === undefined) {
      throw error;
    }
    payload = JSON.parse(normalizedBody);
  }

  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('Dongle returned an invalid response');
  }

  const data = (payload as { Data?: unknown }).Data;
  if (!Array.isArray(data)) {
    throw new Error('Dongle response has no Data array');
  }

  const power = parseNumericValue(data[6]);
  if (power === undefined || power < 0) {
    throw new Error('Dongle response has no valid production value at Data[6]');
  }

  const totalEnergyKwh = parseNumericValue(data[9]);
  const serialNumber = (payload as { SN?: unknown }).SN;
  const reading: SolaxReading = { power };
  if (totalEnergyKwh !== undefined && totalEnergyKwh >= 0) {
    reading.totalEnergyKwh = totalEnergyKwh;
  }
  if (typeof serialNumber === 'string' && serialNumber.trim().length > 0) {
    reading.serialNumber = serialNumber.trim();
  }

  return reading;
}

export class SolaxClient {

  private readonly timeoutMs: number;

  private readonly request: typeof http.request;

  public constructor(options: SolaxClientOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0 || this.timeoutMs > MAX_TIMEOUT_MS) {
      throw new Error(`Timeout must be between 1 and ${MAX_TIMEOUT_MS} milliseconds`);
    }
    this.request = options.request ?? http.request;
  }

  public async read(host: unknown, signal?: AbortSignal): Promise<SolaxReading> {
    validateHost(host);
    if (signal?.aborted) {
      throw new Error('SolaX dongle request cancelled');
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let responseBytes = 0;
      const chunks: Buffer[] = [];
      let timeout: ReturnType<typeof setTimeout> | undefined;
      let request: http.ClientRequest | undefined;
      let abort: () => void = () => undefined;

      const cleanup = () => {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
      };

      const fail = (error: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(error);
      };

      abort = () => {
        fail(new Error('SolaX dongle request cancelled'));
        request?.destroy();
      };

      const activeRequest = this.request({
        host,
        method: 'GET',
        path: ENDPOINT,
        headers: { accept: 'application/json' },
      }, (response) => {
        if (response.statusCode === undefined || response.statusCode < 200 || response.statusCode >= 300) {
          response.resume();
          fail(new Error(`Dongle returned HTTP ${response.statusCode ?? 'unknown'}`));
          return;
        }

        response.on('data', (chunk: Buffer | string) => {
          if (settled) {
            return;
          }
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          responseBytes += buffer.length;
          if (responseBytes > MAX_RESPONSE_BYTES) {
            fail(new Error('Dongle response is too large'));
            request?.destroy();
            return;
          }
          chunks.push(buffer);
        });

        response.on('error', () => fail(new Error('Could not read the dongle response')));
        response.on('end', () => {
          if (settled) {
            return;
          }
          try {
            const reading = parseResponse(Buffer.concat(chunks).toString('utf8'));
            settled = true;
            cleanup();
            resolve(reading);
          } catch (error) {
            fail(error instanceof Error ? error : new Error('Invalid dongle response'));
          }
        });
      });

      request = activeRequest;
      activeRequest.on('error', () => fail(new Error('Could not connect to the SolaX dongle')));
      // The request timeout is cleared whenever this request settles.
      // eslint-disable-next-line homey-app/global-timers
      timeout = setTimeout(() => {
        fail(new Error('SolaX dongle request timed out'));
        request?.destroy();
      }, this.timeoutMs);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) {
        abort();
      } else {
        activeRequest.end();
      }
    });
  }

}

export const solaxClient = new SolaxClient();
