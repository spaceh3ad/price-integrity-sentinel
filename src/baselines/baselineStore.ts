import { PriceReading } from "../lib/math";

/**
 * In-memory store of the last settled price observed per key (vault address,
 * market/asset pair, etc.). Bots are long-running processes, so state persists
 * across blocks. Kept pure/testable with no ambient dependencies.
 *
 * For v1 this holds a single "last value" per key; the interface is a seam so a
 * windowed/adaptive implementation can replace it without touching callers.
 */
export class BaselineStore {
  private readonly values: Map<string, PriceReading>;

  constructor(seed?: Record<string, PriceReading>) {
    this.values = new Map<string, PriceReading>();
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
    if (key) this.values.delete(key);
    else this.values.clear();
  }
}
