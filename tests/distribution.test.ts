import assert from "node:assert/strict";
import { test } from "node:test";
import { selectProvidersForRule, type RuleCandidate } from "../src/lib/selection.ts";

function makeProviders(overrides: Record<number, Partial<RuleCandidate>> = {}) {
  const map = new Map<number, RuleCandidate>();
  for (let id = 1; id <= 8; id += 1) {
    map.set(id, {
      id,
      name: `Provider ${id}`,
      email: `provider${id}@prowider.local`,
      isActive: true,
      monthlyQuota: 10,
      usedQuota: 0,
      ...overrides[id],
    });
  }
  return map;
}

test("Service 1 assigns Provider 1 plus fair rotation from 2, 3, 4", () => {
  const providers = makeProviders();
  let cursor = 0;
  const counts = new Map<number, number>();

  for (let i = 0; i < 6; i += 1) {
    const result = selectProvidersForRule(
      {
        mandatoryProviderIds: [1],
        poolProviderIds: [2, 3, 4],
        poolPickCount: 2,
        rotationCursor: cursor,
      },
      providers
    );
    assert.equal(result.ok, true);
    if (!result.ok) continue;

    assert.equal(result.providerIds.length, 3);
    assert.equal(new Set(result.providerIds).size, 3);
    assert.equal(result.providerIds[0], 1);

    for (const id of result.providerIds) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
      providers.get(id)!.usedQuota += 1;
    }
    cursor = result.nextCursor;
  }

  assert.equal(counts.get(1), 6);
  assert.equal(counts.get(2), 4);
  assert.equal(counts.get(3), 4);
  assert.equal(counts.get(4), 4);
});

test("Service 2 assigns Provider 5 plus fair rotation from 6, 7, 8", () => {
  const providers = makeProviders();
  let cursor = 0;
  const picks: number[][] = [];

  for (let i = 0; i < 3; i += 1) {
    const result = selectProvidersForRule(
      {
        mandatoryProviderIds: [5],
        poolProviderIds: [6, 7, 8],
        poolPickCount: 2,
        rotationCursor: cursor,
      },
      providers
    );
    assert.equal(result.ok, true);
    if (!result.ok) continue;
    picks.push(result.providerIds);
    cursor = result.nextCursor;
  }

  assert.deepEqual(picks, [
    [5, 6, 7],
    [5, 8, 6],
    [5, 7, 8],
  ]);
  assert.equal(cursor, 0);
});

test("Service 3 assigns Providers 1 and 4 plus round-robin across 2, 3, 5, 6, 7, 8", () => {
  const providers = makeProviders();
  let cursor = 0;
  const thirdPicks: number[] = [];

  for (let i = 0; i < 6; i += 1) {
    const result = selectProvidersForRule(
      {
        mandatoryProviderIds: [1, 4],
        poolProviderIds: [2, 3, 5, 6, 7, 8],
        poolPickCount: 1,
        rotationCursor: cursor,
      },
      providers
    );
    assert.equal(result.ok, true);
    if (!result.ok) continue;
    assert.deepEqual(result.providerIds.slice(0, 2), [1, 4]);
    thirdPicks.push(result.providerIds[2]);
    cursor = result.nextCursor;
  }

  assert.deepEqual(thirdPicks, [2, 3, 5, 6, 7, 8]);
  assert.equal(cursor, 0);
});

test("Returns pending reason when mandatory provider is exhausted or inactive", () => {
  const exhausted = makeProviders({ 1: { usedQuota: 10 } });
  const r1 = selectProvidersForRule(
    {
      mandatoryProviderIds: [1],
      poolProviderIds: [2, 3, 4],
      poolPickCount: 2,
      rotationCursor: 0,
    },
    exhausted
  );
  assert.equal(r1.ok, false);
  if (!r1.ok) assert.match(r1.reason, /exhausted/i);

  const inactive = makeProviders({ 4: { isActive: false } });
  const r2 = selectProvidersForRule(
    {
      mandatoryProviderIds: [1, 4],
      poolProviderIds: [2, 3, 5, 6, 7, 8],
      poolPickCount: 1,
      rotationCursor: 0,
    },
    inactive
  );
  assert.equal(r2.ok, false);
  if (!r2.ok) assert.match(r2.reason, /inactive/i);
});

test("Skips inactive or exhausted pool providers without partial allocation", () => {
  const onePoolLeft = makeProviders({
    2: { isActive: false },
    3: { usedQuota: 10 },
  });
  const blocked = selectProvidersForRule(
    {
      mandatoryProviderIds: [1],
      poolProviderIds: [2, 3, 4],
      poolPickCount: 2,
      rotationCursor: 0,
    },
    onePoolLeft
  );
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.match(blocked.reason, /Only 1 of 2/i);

  const twoPoolLeft = makeProviders({
    2: { isActive: false },
  });
  const allowed = selectProvidersForRule(
    {
      mandatoryProviderIds: [1],
      poolProviderIds: [2, 3, 4],
      poolPickCount: 2,
      rotationCursor: 0,
    },
    twoPoolLeft
  );
  assert.equal(allowed.ok, true);
  if (allowed.ok) assert.deepEqual(allowed.providerIds, [1, 3, 4]);
});
