export type RuleCandidate = {
  id: number;
  name: string;
  email: string;
  isActive: boolean;
  monthlyQuota: number;
  usedQuota: number;
};

export type DistributionRule = {
  mandatoryProviderIds: number[];
  poolProviderIds: number[];
  poolPickCount: number;
  rotationCursor: number;
};

export type SelectionResult =
  | { ok: true; providerIds: number[]; nextCursor: number }
  | { ok: false; reason: string };

const REQUIRED_PROVIDERS_PER_LEAD = 3;

export function selectProvidersForRule(
  rule: DistributionRule,
  providersById: Map<number, RuleCandidate>
): SelectionResult {
  const selectedIds: number[] = [];
  const selectedSet = new Set<number>();

  for (const mandatoryId of rule.mandatoryProviderIds) {
    const provider = providersById.get(mandatoryId);
    if (!provider) {
      return { ok: false, reason: `Mandatory provider #${mandatoryId} was not found.` };
    }
    if (!provider.isActive) {
      return { ok: false, reason: `Mandatory provider ${provider.name} is inactive.` };
    }
    if (provider.usedQuota >= provider.monthlyQuota) {
      return {
        ok: false,
        reason: `Mandatory provider ${provider.name} exhausted monthly quota (${provider.usedQuota}/${provider.monthlyQuota}).`,
      };
    }
    if (!selectedSet.has(provider.id)) {
      selectedSet.add(provider.id);
      selectedIds.push(provider.id);
    }
  }

  const pool = rule.poolProviderIds;
  let pickedFromPool = 0;
  let lastPickedIndex = -1;

  if (pool.length > 0 && rule.poolPickCount > 0) {
    const startIndex = rule.rotationCursor % pool.length;
    for (let offset = 0; offset < pool.length && pickedFromPool < rule.poolPickCount; offset += 1) {
      const idx = (startIndex + offset) % pool.length;
      const candidateId = pool[idx];
      if (selectedSet.has(candidateId)) continue;

      const candidate = providersById.get(candidateId);
      if (!candidate || !candidate.isActive || candidate.usedQuota >= candidate.monthlyQuota) {
        continue;
      }

      selectedSet.add(candidate.id);
      selectedIds.push(candidate.id);
      pickedFromPool += 1;
      lastPickedIndex = idx;
    }
  }

  if (pickedFromPool < rule.poolPickCount) {
    return {
      ok: false,
      reason: `Only ${pickedFromPool} of ${rule.poolPickCount} eligible rotation providers available.`,
    };
  }

  if (
    selectedIds.length !== REQUIRED_PROVIDERS_PER_LEAD ||
    selectedSet.size !== REQUIRED_PROVIDERS_PER_LEAD
  ) {
    return {
      ok: false,
      reason: `Allocation rule must select exactly ${REQUIRED_PROVIDERS_PER_LEAD} distinct providers.`,
    };
  }

  const nextCursor =
    rule.poolPickCount > 0 && lastPickedIndex >= 0
      ? (lastPickedIndex + 1) % pool.length
      : rule.rotationCursor;

  return { ok: true, providerIds: selectedIds, nextCursor };
}
