/**
 * Time is injected, never read ambiently, so detection logic stays deterministic
 * and reproducible in tests.
 */

export interface Clock {
  /** Current unix time in whole seconds. */
  nowSeconds(): number;
}

export const systemClock: Clock = {
  nowSeconds: () => Math.floor(Date.now() / 1000),
};

export function fixedClock(seconds: number): Clock {
  return { nowSeconds: () => seconds };
}
