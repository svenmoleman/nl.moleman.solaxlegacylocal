export interface SolaxMeterCounterState {
  lastRawKwh: number;
  offsetKwh: number;
  totalKwh: number;
}

export interface SolaxMeterCounterOptions {
  getState: () => unknown;
  setState: (state: SolaxMeterCounterState) => Promise<void>;
  getMeterPower: () => unknown;
  setMeterPower: (value: number) => Promise<void>;
  warn?: () => void;
}

function parseState(value: unknown): SolaxMeterCounterState | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  const state = value as Partial<SolaxMeterCounterState>;
  if (typeof state.lastRawKwh !== 'number'
    || !Number.isFinite(state.lastRawKwh)
    || state.lastRawKwh < 0
    || typeof state.offsetKwh !== 'number'
    || !Number.isFinite(state.offsetKwh)
    || state.offsetKwh < 0
    || typeof state.totalKwh !== 'number'
    || !Number.isFinite(state.totalKwh)
    || state.totalKwh < 0) {
    return undefined;
  }

  return {
    lastRawKwh: state.lastRawKwh,
    offsetKwh: state.offsetKwh,
    totalKwh: state.totalKwh,
  };
}

function parseMeterPower(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

export class SolaxMeterCounter {

  private readonly getState: SolaxMeterCounterOptions['getState'];

  private readonly setState: SolaxMeterCounterOptions['setState'];

  private readonly getMeterPower: SolaxMeterCounterOptions['getMeterPower'];

  private readonly setMeterPower: SolaxMeterCounterOptions['setMeterPower'];

  private readonly warn: () => void;

  public constructor(options: SolaxMeterCounterOptions) {
    this.getState = options.getState;
    this.setState = options.setState;
    this.getMeterPower = options.getMeterPower;
    this.setMeterPower = options.setMeterPower;
    this.warn = options.warn ?? (() => undefined);
  }

  public async update(rawKwh: number): Promise<void> {
    if (!Number.isFinite(rawKwh) || rawKwh < 0) {
      throw new Error('Lifetime energy must be a non-negative finite number');
    }

    const previousState = parseState(this.getState());
    const currentMeterPower = parseMeterPower(this.getMeterPower());
    let offsetKwh = previousState?.offsetKwh ?? 0;
    let totalKwh: number;

    if (previousState) {
      if (rawKwh < previousState.lastRawKwh) {
        offsetKwh = Math.max(offsetKwh, previousState.totalKwh - rawKwh);
        this.warn();
      }
      totalKwh = rawKwh + offsetKwh;
      if (totalKwh < previousState.totalKwh) {
        offsetKwh = previousState.totalKwh - rawKwh;
        totalKwh = previousState.totalKwh;
      }
    } else {
      offsetKwh = Math.max(0, (currentMeterPower ?? 0) - rawKwh);
      totalKwh = rawKwh + offsetKwh;
    }

    if (currentMeterPower !== undefined && currentMeterPower > totalKwh) {
      offsetKwh = currentMeterPower - rawKwh;
      totalKwh = currentMeterPower;
    }

    if (!Number.isFinite(offsetKwh) || !Number.isFinite(totalKwh)) {
      throw new Error('Lifetime energy exceeded the supported numeric range');
    }

    const nextState: SolaxMeterCounterState = { lastRawKwh: rawKwh, offsetKwh, totalKwh };
    if (JSON.stringify(nextState) !== JSON.stringify(previousState)) {
      await this.setState(nextState);
    }
    await this.setMeterPower(totalKwh);
  }

}
