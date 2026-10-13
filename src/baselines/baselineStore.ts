import { PriceReading } from "../lib/math";
import { BaselineStats } from "./anomaly";

/** Maximum number of recent samples retained per key in the adaptive window. */
export const WINDOW_SIZE = 64;

/**
 * In-memory store of the last settled price observed per key (vault address,
 * market/asset pair, etc.). Bots are long-running processes, so state persists
 * across blocks. Kept pure/testable with no ambient dependencies.
 *
 * Two APIs coexist:
 *  - `get`/`set`/`has`/`clear`: the original "last value" baseline, kept intact
 *    because the static-threshold path and the precision corpus depend on it.
 *  - `record`/`stats`: a bounded window of recent human-readable samples per
 *    key, backing adaptive z-score detection.
 */
export class BaselineStore {
  private readonly values: Map<string, PriceReading>;
  private readonly windows: Map<string, number[]>;

  constructor(seed?: Record<string, PriceReading>) {
    this.values = new Map<string, PriceReading>();
    this.windows = new Map<string, number[]>();
    if (seed) {
      for (const [k, v] of Object.entries(seed)) this.values.set(k, v);
    }
  }

  get(key: string): PriceReading | undefined {
    return this.values.get(key);
  }

  has(key: string): boolean {
    return this.values.has(key);
  }

  set(key: string, value: PriceReading): void {
    this.values.set(key, value);
  }

  clear(key?: string): void {
    if (key) {
      this.values.delete(key);
      this.windows.delete(key);
    } else {
      this.values.clear();
      this.windows.clear();
    }
  }

  /**
   * Append one sample to the key's bounded window, evicting the oldest once
   * `WINDOW_SIZE` samples are held. Independent of the `get`/`set` baseline.
   */
  record(key: string, value: number): void {
    const window = this.windows.get(key) ?? [];
    window.push(value);
    if (window.length > WINDOW_SIZE) window.splice(0, window.length - WINDOW_SIZE);
    this.windows.set(key, window);
  }

  /**
   * Summary statistics over the key's window. `stddev` is the sample standard
   * deviation (n-1 denominator) and is 0 when fewer than two samples exist,
   * where spread is undefined.
   */
  stats(key: string): BaselineStats {
    const window = this.windows.get(key) ?? [];
    const count = window.length;
    if (count === 0) return { count: 0, mean: 0, stddev: 0 };

    const mean = window.reduce((sum, v) => sum + v, 0) / count;
    if (count < 2) return { count, mean, stddev: 0 };

    const variance =
      window.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / (count - 1);
    return { count, mean, stddev: Math.sqrt(variance) };
  }
}
