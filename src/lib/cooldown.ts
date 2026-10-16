import { Finding } from "forta-agent";

/**
 * Stable identity for a finding, used to decide whether two findings are "the
 * same alert". Combines the alert kind with the subject (market / vault /
 * oracle) and the priced asset, so distinct markets and assets never share a
 * cooldown slot.
 */
export function cooldownKey(finding: Finding): string {
  const m = finding.metadata as Record<string, string | undefined>;
  const subject = m.marketAddress ?? m.vault ?? m.oracle ?? finding.name;
  const asset = m.assetAddress ?? m.asset ?? "";
  return `${finding.alertId}|${subject}|${asset}`;
}

/**
 * Rate-limits findings across blocks. The idle watch sweep evaluates every
 * market on every block, so a persistent condition otherwise re-emits the same
 * alert thousands of times a day. `Cooldown` lets each key through at most once
 * per `windowBlocks`, turning a continuous breach into a periodic reminder
 * rather than a flood.
 *
 * State is held in-process, so a bot restart starts a fresh window.
 */
export class Cooldown {
  private readonly lastEmit = new Map<string, number>();

  constructor(private readonly windowBlocks: number) {}

  /** True the first time a key is seen, then at most once per window. */
  allow(key: string, block: number): boolean {
    const previous = this.lastEmit.get(key);
    if (previous !== undefined && block - previous < this.windowBlocks) return false;
    this.lastEmit.set(key, block);
    return true;
  }

  /** Keep only the findings whose key is due to be emitted at `block`. */
  filter(findings: Finding[], block: number): Finding[] {
    return findings.filter((f) => this.allow(cooldownKey(f), block));
  }
}
