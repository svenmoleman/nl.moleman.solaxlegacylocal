// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import type { SolaxReading } from './solax-client.js';
// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import { validateHost } from './solax-client.js';
// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import { validatePollInterval } from './settings.js';

type Timer = ReturnType<typeof setTimeout>;

export interface SolaxPollerOptions {
  read: (host: string, signal: AbortSignal) => Promise<SolaxReading>;
  setPower: (power: number) => Promise<void>;
  setTotalEnergy: (energyKwh: number) => Promise<void>;
  setAvailable: () => Promise<void>;
  setUnavailable: (error: unknown) => Promise<void>;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
}

export class SolaxPoller {

  private readonly read: SolaxPollerOptions['read'];

  private readonly setPower: SolaxPollerOptions['setPower'];

  private readonly setTotalEnergy: SolaxPollerOptions['setTotalEnergy'];

  private readonly setAvailable: SolaxPollerOptions['setAvailable'];

  private readonly setUnavailable: SolaxPollerOptions['setUnavailable'];

  private readonly schedule: typeof setTimeout;

  private readonly cancelTimer: typeof clearTimeout;

  private host = '';

  private intervalMs = 0;

  private generation = 0;

  private stopped = true;

  private disposed = false;

  private timer: Timer | undefined;

  private controller: AbortController | undefined;

  private activeCycle: Promise<void> | undefined;

  public constructor(options: SolaxPollerOptions) {
    this.read = options.read;
    this.setPower = options.setPower;
    this.setTotalEnergy = options.setTotalEnergy;
    this.setAvailable = options.setAvailable;
    this.setUnavailable = options.setUnavailable;
    this.schedule = options.setTimeout ?? setTimeout;
    this.cancelTimer = options.clearTimeout ?? clearTimeout;
  }

  public async start(host: unknown, pollIntervalSeconds: unknown): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.stopped = false;
    try {
      await this.applyConfiguration(host, pollIntervalSeconds);
    } catch (error) {
      this.stopped = true;
      throw error;
    }
  }

  public async reconfigure(host: unknown, pollIntervalSeconds: unknown): Promise<void> {
    if (this.disposed) {
      return;
    }
    if (this.stopped) {
      await this.start(host, pollIntervalSeconds);
      return;
    }
    await this.applyConfiguration(host, pollIntervalSeconds);
  }

  public async stop(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.generation += 1;
    this.clearScheduledPoll();
    this.controller?.abort();
    await this.activeCycle;
  }

  private async applyConfiguration(host: unknown, pollIntervalSeconds: unknown): Promise<void> {
    validateHost(host);
    const pollInterval = validatePollInterval(pollIntervalSeconds);
    this.host = host;
    this.intervalMs = pollInterval * 1000;
    const generation = ++this.generation;
    this.clearScheduledPoll();
    this.controller?.abort();

    const previousCycle = this.activeCycle;
    if (previousCycle) {
      await previousCycle;
    }
    if (this.isCurrent(generation)) {
      await this.startCycle(generation);
    }
  }

  private startCycle(generation: number): Promise<void> {
    const cycle = this.runCycle(generation);
    this.activeCycle = cycle;
    const finish = () => {
      if (this.activeCycle === cycle) {
        this.activeCycle = undefined;
      }
      if (this.isCurrent(generation)) {
        this.scheduleNextPoll(generation);
      }
    };
    cycle.then(finish, finish).catch(() => undefined);
    return cycle;
  }

  private async runCycle(generation: number): Promise<void> {
    const controller = new AbortController();
    this.controller = controller;

    try {
      const reading = await this.read(this.host, controller.signal);
      if (!this.isCurrent(generation)) {
        return;
      }
      if (!Number.isFinite(reading.power) || reading.power < 0) {
        throw new Error('Dongle returned an invalid production value');
      }
      await this.setPower(reading.power);
      if (!this.isCurrent(generation)) {
        return;
      }
      if (typeof reading.totalEnergyKwh === 'number'
        && Number.isFinite(reading.totalEnergyKwh)
        && reading.totalEnergyKwh >= 0) {
        await this.setTotalEnergy(reading.totalEnergyKwh);
      }
      if (this.isCurrent(generation)) {
        await this.setAvailable();
      }
    } catch (error) {
      if (this.isCurrent(generation) && !controller.signal.aborted) {
        await this.setUnavailable(error).catch(() => undefined);
      }
    } finally {
      if (this.controller === controller) {
        this.controller = undefined;
      }
    }
  }

  private scheduleNextPoll(generation: number): void {
    this.timer = this.schedule(() => {
      this.timer = undefined;
      if (this.isCurrent(generation) && !this.activeCycle) {
        this.startCycle(generation).catch(() => undefined);
      }
    }, this.intervalMs);
  }

  private clearScheduledPoll(): void {
    if (this.timer !== undefined) {
      this.cancelTimer(this.timer);
      this.timer = undefined;
    }
  }

  private isCurrent(generation: number): boolean {
    return !this.stopped && generation === this.generation;
  }

}
