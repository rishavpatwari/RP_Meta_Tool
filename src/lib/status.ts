import type { BrandRole, ItemStatus } from '@/db/schema';

/**
 * Review lifecycle for assets and copy.
 *   draft -> in_review -> approved -> (live, set only by the launch engine) -> retired
 * A reviewer can send an item back to draft. Retired items can be reopened as draft.
 */
const TRANSITIONS: Record<ItemStatus, ItemStatus[]> = {
  draft: ['in_review', 'retired'],
  in_review: ['approved', 'draft', 'retired'],
  approved: ['retired', 'draft'],
  live: ['retired'],
  retired: ['draft']
};

/** Which roles may move an item INTO each status. */
const ROLE_FOR_TARGET: Record<ItemStatus, BrandRole[]> = {
  draft: ['admin', 'editor', 'reviewer'],
  in_review: ['admin', 'editor', 'reviewer'],
  approved: ['admin', 'reviewer'],
  live: [], // never from the UI: only the Phase 2 launch engine sets this
  retired: ['admin', 'editor', 'reviewer']
};

export function allowedNextStatuses(from: ItemStatus, role: BrandRole | null): ItemStatus[] {
  if (!role) return [];
  return (TRANSITIONS[from] ?? []).filter(to => ROLE_FOR_TARGET[to].includes(role));
}

export function canTransition(from: ItemStatus, to: ItemStatus, role: BrandRole | null): boolean {
  return allowedNextStatuses(from, role).includes(to);
}

export const STATUS_LABEL: Record<ItemStatus, string> = {
  draft: 'Draft',
  in_review: 'In review',
  approved: 'Approved',
  live: 'Live',
  retired: 'Retired'
};
