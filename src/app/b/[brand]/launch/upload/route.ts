import { NextResponse } from 'next/server';
import { canEdit, requireBrand } from '@/lib/auth';
import { canTransition } from '@/lib/status';
import { createAsset } from '@/lib/services/assets';
import { changeStatus } from '@/lib/services/review';
import { db } from '@/db';
import { assets } from '@/db/schema';
import { eq } from 'drizzle-orm';

/**
 * One image from the quick launch's folder drop. Sent one file at a time, so a folder of any size
 * fits under Cloud Run's request limit. The subfolder name becomes the image's group (route), which
 * is how each ad set finds its own images.
 */
export async function POST(req: Request, { params }: { params: Promise<{ brand: string }> }) {
  const { user, brand, role } = await requireBrand((await params).brand);
  if (!canEdit(role)) return NextResponse.json({ error: 'Your role can only view' }, { status: 403 });
  const form = await req.formData();
  const file = form.get('file');
  if (!file || typeof file === 'string' || !file.size) return NextResponse.json({ error: 'No file' }, { status: 400 });
  const productId = String(form.get('productId') ?? '');
  const route = String(form.get('route') ?? '').trim().slice(0, 120) || null;
  const language = String(form.get('language') ?? '') || null;
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return NextResponse.json({ error: 'Pick the product first' }, { status: 400 });
  try {
    const r = await createAsset({
      brand,
      data: Buffer.from(await file.arrayBuffer()),
      fileName: file.name,
      mimeType: file.type,
      productId,
      language,
      source: 'upload',
      route,
      userId: user.id
    });
    let asset = r.asset;
    // The same picture dropped again joins this folder's ad set.
    if (r.duplicate) {
      [asset] = await db.update(assets).set({ route, productId, language: language ?? asset.language }).where(eq(assets.id, asset.id)).returning();
    }
    let approved = asset.status === 'approved' || asset.status === 'live';
    if (!approved && canTransition('in_review', 'approved', role)) {
      if (asset.status === 'draft') await changeStatus({ brand, role, userId: user.id, itemType: 'asset', itemId: asset.id, to: 'in_review' });
      await changeStatus({ brand, role, userId: user.id, itemType: 'asset', itemId: asset.id, to: 'approved' });
      approved = true;
    }
    return NextResponse.json({ id: asset.id, approved, duplicate: r.duplicate, kind: asset.kind });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
