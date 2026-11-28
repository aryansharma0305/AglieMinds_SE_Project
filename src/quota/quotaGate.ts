/**
 * Quota boundary used before YouTube writes (FR-5.9). The real Redis-backed gate belongs to FR-8;
 * until then the no-op gate lets everything through and the interface keeps callers unchanged.
 */
export interface QuotaUnits { general: number; search: number }

export interface QuotaGate {
  /** Reserve units for a whole operation before any call. Throws QUOTA_EXCEEDED when short. */
  reserve(units: QuotaUnits): Promise<void>;
}

export class NoopQuotaGate implements QuotaGate {
  async reserve(): Promise<void> { /* FR-8 pending */ }
}

/** YouTube Data API v3 costs used by FR-5 (FR-8.1 will move these into the versioned cost table). */
export const COST = { list: 1, insert: 50 } as const;
