/**
 * Quota boundary for whole-operation reservations. QuotaService draws actual attempts from these
 * tickets and releases unused units when the request finishes.
 */
export interface QuotaUnits { general: number; search: number }

export interface QuotaGate {
  /** Reserve units for a whole operation before any call. Throws QUOTA_EXCEEDED when short. */
  reserve(units: QuotaUnits): Promise<void>;
}

/** Costs shared with the versioned granular table in quota/backend.ts. */
export const COST = { list: 1, insert: 50 } as const;
