import { db } from '@/db';
import { auditLog } from '@/db/schema';

export async function audit(entry: {
  userId?: string | null;
  brandId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  detail?: Record<string, unknown>;
}) {
  await db.insert(auditLog).values({
    userId: entry.userId ?? null,
    brandId: entry.brandId ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    detail: entry.detail ?? {}
  });
}
