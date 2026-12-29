/* eslint-disable @typescript-eslint/no-misused-promises */
// All methods are awaited, but some of the types are outdated.

import Homey from 'homey';
// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import { SolaxPoller } from './solax-poller.js';
// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import type { AppPollInterval } from './settings.js';
// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import {
  createAppPollInterval,
  PollIntervalError,
  resolvePollInterval,
  validatePollInterval,
  // eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
} from './settings.js';
// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import { solaxClient, validateHost } from './solax-client.js';
// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import { SolaxMeterCounter } from './solax-meter-counter.js';
// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import { removeLegacyDailyEnergyCapability } from './solax-capability-migration.js';

export default class MyDevice extends Homey.Device {

  private appPollInterval: AppPollInterval | undefined;

  private readonly meterCounter = new SolaxMeterCounter({
    getState: () => this.getStoreValue('solax_meter_counter'),
    setState: (state) => this.setStoreValue('solax_meter_counter', state),
    getMeterPower: () => this.getCapabilityValue('meter_power'),
    setMeterPower: (value) => this.setCapabilityValue('meter_power', value),
    warn: () => this.log('SolaX lifetime energy decreased; preserving Homey meter_power'),
  });

  private readonly poller = new SolaxPoller({
    read: (host, signal) => solaxClient.read(host, signal),
    setPower: (power) => this.setCapabilityValue('measure_power', power),
    setTotalEnergy: (energyKwh) => this.meterCounter.update(energyKwh),
    setAvailable: () => this.setAvailable(),
    setUnavailable: async () => {
      this.log('SolaX dongle read failed');
      await this.setUnavailable(this.homey.__('device.errors.unavailable'));
    },
  });

  public override async onInit() {
    const { host, poll_interval: pollInterval } = this.getSettings();
    await removeLegacyDailyEnergyCapability(this);

    const appPollInterval = createAppPollInterval(this.homey.settings, (interval) => {
      this.applyAppPollInterval(interval).catch((error: unknown) => {
        this.log('Could not apply app polling interval', error);
      });
    });

    try {
      validateHost(host);
      validatePollInterval(pollInterval);
      const currentAppInterval = appPollInterval.start();
      this.appPollInterval = appPollInterval;
      await this.poller.start(host, resolvePollInterval(currentAppInterval, pollInterval));
    } catch (error) {
      appPollInterval.stop();
      this.appPollInterval = undefined;
      const errorKey = error instanceof PollIntervalError ? 'invalid_interval' : 'invalid_host';
      await this.setUnavailable(this.homey.__(`device.errors.${errorKey}`));
    }
  }

  public override async onSettings({ oldSettings, newSettings, changedKeys }: {
    oldSettings: Record<string, unknown>;
    newSettings: Record<string, unknown>;
    changedKeys: string[];
  }): Promise<string | void> {
    if (!changedKeys.includes('host') && !changedKeys.includes('poll_interval')) {
      return undefined;
    }

    const { host, poll_interval: pollIntervalSetting } = newSettings;
    try {
      validateHost(host);
    } catch (error) {
      if (error instanceof Error) {
        await this.setSettings(oldSettings);
        return this.homey.__('device.errors.invalid_host');
      }
      throw error;
    }

    let pollInterval: number;
    try {
      pollInterval = resolvePollInterval(this.appPollInterval?.get(), pollIntervalSetting);
    } catch (error) {
      if (error instanceof Error) {
        await this.setSettings(oldSettings);
        return this.homey.__('device.errors.invalid_interval');
      }
      throw error;
    }

    await this.poller.reconfigure(host, pollInterval);
    return undefined;
  }

  private async applyAppPollInterval(pollInterval: number | undefined): Promise<void> {
    const { host, poll_interval: deviceInterval } = this.getSettings();
    await this.poller.reconfigure(host, resolvePollInterval(pollInterval, deviceInterval));
  }

  private stopAppPollIntervalListener(): void {
    this.appPollInterval?.stop();
    this.appPollInterval = undefined;
  }

  public override async onDeleted() {
    this.stopAppPollIntervalListener();
    await this.poller.stop();
  }

  public override async onUninit() {
    this.stopAppPollIntervalListener();
    await this.poller.stop();
  }

}
