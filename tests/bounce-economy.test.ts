/**
 * خط وكرة economy gates — Astra's exact price/pay tables, the 516,828
 * total, atomic purchases, and Claude's cash formatting. Payment is FLAT
 * (Aziz's ruling): these tables are the whole economy — no multipliers.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bounceValueCost,
  bounceValuePay,
  bouncinessCost,
  bouncinessRestitution,
  buyUpgrade,
  formatCash,
  maxLinesCapacity,
  maxLinesCost,
  nextMilestone,
  previousMilestone,
  totalUpgradeSpend,
  upgradeCost,
  type Wallet,
} from '../packages/games/bounce/economy.ts';

test('Bounce Value pays floor((V+2)^2/4): 1..169 across 25 states', () => {
  assert.equal(bounceValuePay(0), 1);
  assert.equal(bounceValuePay(1), 2);
  assert.equal(bounceValuePay(2), 4);
  assert.equal(bounceValuePay(3), 6);
  assert.equal(bounceValuePay(4), 9);
  assert.equal(bounceValuePay(5), 12);
  assert.equal(bounceValuePay(24), 169);
});

test('Bounce Value cost anchors (Astra)', () => {
  assert.equal(bounceValueCost(1), 10);
  assert.equal(bounceValueCost(5), 234);
  assert.equal(bounceValueCost(10), 2070);
  assert.equal(bounceValueCost(15), 8704);
  assert.equal(bounceValueCost(20), 25190);
  assert.equal(bounceValueCost(24), 50076);
});

test('Max Lines: capacity 2+L (max 14) and cost anchors', () => {
  assert.equal(maxLinesCapacity(0), 2);
  assert.equal(maxLinesCapacity(1), 3);
  assert.equal(maxLinesCapacity(12), 14);
  assert.equal(maxLinesCost(1), 24);
  assert.equal(maxLinesCost(2), 102);
  assert.equal(maxLinesCost(5), 1320);
  assert.equal(maxLinesCost(10), 14190);
  assert.equal(maxLinesCost(12), 27612);
});

test('Bounciness: e = 0.60 + 0.03B (max 0.96) and cost anchors', () => {
  assert.ok(Math.abs(bouncinessRestitution(0) - 0.6) < 1e-12);
  assert.ok(Math.abs(bouncinessRestitution(12) - 0.96) < 1e-12);
  assert.equal(bouncinessCost(1), 32);
  assert.equal(bouncinessCost(2), 138);
  assert.equal(bouncinessCost(3), 408);
  assert.equal(bouncinessCost(5), 2040);
  assert.equal(bouncinessCost(10), 24530);
  assert.equal(bouncinessCost(12), 48828);
});

test('total spend for all 48 levels is exactly 516,828', () => {
  assert.equal(totalUpgradeSpend(), 516828);
});

test('upgradeCost is null at max level for every upgrade', () => {
  assert.equal(upgradeCost('bounceValue', 24), null);
  assert.equal(upgradeCost('maxLines', 12), null);
  assert.equal(upgradeCost('bounciness', 12), null);
  assert.equal(upgradeCost('bounceValue', 0), 10);
});

test('purchases are atomic: failures never touch cash or levels', () => {
  const wallet: Wallet = { cash: 9, levels: { bounceValue: 0, maxLines: 0, bounciness: 0 } };
  const poor = buyUpgrade(wallet, 'bounceValue'); // costs 10
  assert.deepEqual(poor, { ok: false, reason: 'CANT_AFFORD', missing: 1, etaSec: null });
  assert.equal(wallet.cash, 9);
  assert.equal(wallet.levels.bounceValue, 0);

  wallet.cash = 10;
  const bought = buyUpgrade(wallet, 'bounceValue');
  assert.deepEqual(bought, { ok: true, level: 1, newValue: 2, cost: 10 });
  assert.equal(wallet.cash, 0);
  assert.equal(wallet.levels.bounceValue, 1);

  const maxedWallet: Wallet = {
    cash: 999999,
    levels: { bounceValue: 24, maxLines: 12, bounciness: 12 },
  };
  assert.deepEqual(buyUpgrade(maxedWallet, 'maxLines'), { ok: false, reason: 'MAXED', value: 14 });
  assert.equal(maxedWallet.cash, 999999);
});

test('buying every level in order costs exactly the Astra total', () => {
  const wallet: Wallet = {
    cash: 516828,
    levels: { bounceValue: 0, maxLines: 0, bounciness: 0 },
  };
  for (const id of ['bounceValue', 'maxLines', 'bounciness'] as const) {
    for (;;) {
      const result = buyUpgrade(wallet, id);
      if (!result.ok) {
        assert.equal(result.reason, 'MAXED');
        break;
      }
    }
  }
  assert.equal(wallet.cash, 0);
  assert.deepEqual(wallet.levels, { bounceValue: 24, maxLines: 12, bounciness: 12 });
});

test('formatCash: Latin digits, K/M/B in English, ألف/مليون/مليار in Arabic', () => {
  assert.equal(formatCash(350, 'en'), '350');
  assert.equal(formatCash(350, 'ar'), '350');
  assert.equal(formatCash(1240, 'en'), '1.2K');
  assert.equal(formatCash(1240, 'ar'), '1.2 ألف');
  assert.equal(formatCash(1000000, 'en'), '1M');
  assert.equal(formatCash(1000000, 'ar'), '1 مليون');
  assert.equal(formatCash(2500000000, 'en'), '2.5B');
  assert.equal(formatCash(2500000000, 'ar'), '2.5 مليار');
});

test('milestones step by powers of ten from 100', () => {
  assert.equal(nextMilestone(0), 100);
  assert.equal(previousMilestone(0), 0);
  assert.equal(nextMilestone(100), 1000);
  assert.equal(previousMilestone(100), 100);
  assert.equal(nextMilestone(999), 1000);
  assert.equal(previousMilestone(999), 100);
  assert.equal(nextMilestone(1000), 10000);
  assert.equal(previousMilestone(1000), 1000);
});
