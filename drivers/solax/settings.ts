export const DEFAULT_POLL_INTERVAL_SECONDS = 30;
export const MIN_POLL_INTERVAL_SECONDS = 1;
export const MAX_POLL_INTERVAL_SECONDS = 3600;
export const APP_POLL_INTERVAL_SETTING = 'poll_interval';

export interface AppSettingsStore {
  get(key: string): unknown;
  on(event: 'set' | 'unset', listener: (key: string) => void): this;
  removeListener(event: 'set' | 'unset', listener: (key: string) => void): this;
}

export class PollIntervalError extends Error {
}

export function validatePollInterval(value: unknown): number {
  if (typeof value !== 'number'
    || !Number.isInteger(value)
    || value < MIN_POLL_INTERVAL_SECONDS
    || value > MAX_POLL_INTERVAL_SECONDS) {
    throw new PollIntervalError('Polling interval must be between 1 and 3600 whole seconds');
  }

  return value;
}

export function resolvePollInterval(appValue: unknown, deviceValue: unknown): number {
  if (appValue !== undefined && appValue !== null) {
    return validatePollInterval(appValue);
  }

  return validatePollInterval(deviceValue);
}

export interface AppPollInterval {
  start(): number | undefined;
  get(): number | undefined;
  stop(): void;
}

export function createAppPollInterval(
  settings: AppSettingsStore,
  onChange: (pollInterval: number | undefined) => void,
): AppPollInterval {
  let pollInterval: number | undefined;
  let listening = false;

  const readPollInterval = (): number | undefined => {
    const value = settings.get(APP_POLL_INTERVAL_SETTING);
    return value === undefined || value === null ? undefined : validatePollInterval(value);
  };

  const onSettingsChanged = (key: string) => {
    if (key !== APP_POLL_INTERVAL_SETTING) {
      return;
    }

    let updatedPollInterval: number | undefined;
    try {
      updatedPollInterval = readPollInterval();
    } catch (error) {
      if (error instanceof PollIntervalError) {
        return;
      }
      throw error;
    }

    pollInterval = updatedPollInterval;
    onChange(pollInterval);
  };

  return {
    start() {
      pollInterval = readPollInterval();
      if (!listening) {
        settings.on('set', onSettingsChanged);
        settings.on('unset', onSettingsChanged);
        listening = true;
      }
      return pollInterval;
    },
    get() {
      return pollInterval;
    },
    stop() {
      if (!listening) {
        return;
      }
      settings.removeListener('set', onSettingsChanged);
      settings.removeListener('unset', onSettingsChanged);
      listening = false;
    },
  };
}
