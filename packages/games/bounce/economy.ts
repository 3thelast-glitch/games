/**
 * خط وكرة economy — Astra's exact price/pay tables.
 *
 * Payment is FLAT (Aziz's ruling): every genuine distinct impact pays the
 * full current Bounce Value. There is no impact-strength multiplier, no
 * cooldown and no diminishing return anywhere in this module.
 *
 * All money is integer arithmetic. Persisted totals travel as decimal
 * strings so indefinite play never loses precision.
 */

export type UpgradeId = 'bounceValue' | 'maxLines' | 'bounciness';

export interface UpgradeLevels {
  bounceValue: number;
  maxLines: number;
  bounciness: number;
}

export const MAX_BOUNCE_VALUE_LEVEL = 24;
export const MAX_LINES_LEVEL = 12;
export const MAX_BOUNCINESS_LEVEL = 12;

export function maxLevel(id: UpgradeId): number {
  return id === 'bounceValue'
    ? MAX_BOUNCE_VALUE_LEVEL
    : id === 'maxLines'
      ? MAX_LINES_LEVEL
      : MAX_BOUNCINESS_LEVEL;
}

/** Cash paid per genuine impact at Bounce Value level V: floor((V+2)²/4). */
export function bounceValuePay(level: number): number {
  const v = Math.min(Math.max(level, 0), MAX_BOUNCE_VALUE_LEVEL);
  return Math.floor(((v + 2) * (v + 2)) / 4);
}

/** Cost of buying Bounce Value level k (1-based purchase target). */
export function bounceValueCost(k: number): number {
  const j = k - 1;
  return bounceValuePay(j) * (10 + 2 * j + Math.ceil((j * j) / 2));
}

/** Simultaneously active lines allowed at Max Lines level L: 2 + L. */
export function maxLinesCapacity(level: number): number {
  return 2 + Math.min(Math.max(level, 0), MAX_LINES_LEVEL);
}

/** Cost of buying Max Lines level k. */
export function maxLinesCost(k: number): number {
  const j = k - 1;
  return k * (k + 1) * (12 + 4 * j + j * j);
}

/** Line restitution at Bounciness level B: 0.60 + 0.03·B (max 0.96). */
export function bouncinessRestitution(level: number): number {
  const b = Math.min(Math.max(level, 0), MAX_BOUNCINESS_LEVEL);
  return 0.6 + 0.03 * b;
}

/** Cost of buying Bounciness level k. */
export function bouncinessCost(k: number): number {
  const j = k - 1;
  return k * (k + 1) * (16 + 5 * j + 2 * j * j);
}

/** Cost of the NEXT level of an upgrade, or null when maxed. */
export function upgradeCost(id: UpgradeId, currentLevel: number): number | null {
  if (currentLevel >= maxLevel(id)) return null;
  const k = currentLevel + 1;
  return id === 'bounceValue'
    ? bounceValueCost(k)
    : id === 'maxLines'
      ? maxLinesCost(k)
      : bouncinessCost(k);
}

/** The value an upgrade has now / would have next (pay, capacity, restitution). */
export function upgradeValue(id: UpgradeId, level: number): number {
  return id === 'bounceValue'
    ? bounceValuePay(level)
    : id === 'maxLines'
      ? maxLinesCapacity(level)
      : bouncinessRestitution(level);
}

/** Total cash required to buy every level of every upgrade: 516,828. */
export function totalUpgradeSpend(): number {
  let total = 0;
  for (let k = 1; k <= MAX_BOUNCE_VALUE_LEVEL; k++) total += bounceValueCost(k);
  for (let k = 1; k <= MAX_LINES_LEVEL; k++) total += maxLinesCost(k);
  for (let k = 1; k <= MAX_BOUNCINESS_LEVEL; k++) total += bouncinessCost(k);
  return total;
}

export type BuyResult =
  | { ok: true; level: number; newValue: number; cost: number }
  | { ok: false; reason: 'CANT_AFFORD'; missing: number; etaSec: number | null }
  | { ok: false; reason: 'MAXED'; value: number };

export interface Wallet {
  cash: number;
  levels: UpgradeLevels;
}

/**
 * Atomic purchase: validates max-level and balance before mutating, so a
 * failed buy never changes cash or levels (no duplicates, no negatives).
 * `etaSec` is filled by the caller when a stable earnings rate is known.
 */
export function buyUpgrade(wallet: Wallet, id: UpgradeId): BuyResult {
  const level = wallet.levels[id];
  const cost = upgradeCost(id, level);
  if (cost === null) return { ok: false, reason: 'MAXED', value: upgradeValue(id, level) };
  if (wallet.cash < cost)
    return { ok: false, reason: 'CANT_AFFORD', missing: cost - wallet.cash, etaSec: null };
  wallet.cash -= cost;
  wallet.levels[id] = level + 1;
  return { ok: true, level: level + 1, newValue: upgradeValue(id, level + 1), cost };
}

/**
 * Compact cash formatting (Claude's microcopy rule): Latin digits, with
 * ألف/مليون/مليار words in Arabic and K/M/B suffixes in English.
 * Examples: 350 → "350", 1240 → "1.2K" / "1.2 ألف".
 */
export function formatCash(value: number, lang: 'en' | 'ar'): string {
  const n = Math.max(0, Math.floor(value));
  const compact = (v: number): string => {
    const r = Math.round(v * 10) / 10;
    return Number.isInteger(r) ? String(r) : r.toFixed(1);
  };
  if (n < 1000) return String(n);
  if (n < 1_000_000)
    return lang === 'ar' ? `${compact(n / 1000)} ألف` : `${compact(n / 1000)}K`;
  if (n < 1_000_000_000)
    return lang === 'ar' ? `${compact(n / 1_000_000)} مليون` : `${compact(n / 1_000_000)}M`;
  return lang === 'ar' ? `${compact(n / 1_000_000_000)} مليار` : `${compact(n / 1_000_000_000)}B`;
}

/** Milestone thresholds for lifetime earnings: 100, 1K, 10K, 100K, … */
export function nextMilestone(lifetimeEarned: number): number {
  let m = 100;
  while (m <= lifetimeEarned) m *= 10;
  return m;
}

export function previousMilestone(lifetimeEarned: number): number {
  let m = 100;
  let prev = 0;
  while (m <= lifetimeEarned) {
    prev = m;
    m *= 10;
  }
  return prev;
}
