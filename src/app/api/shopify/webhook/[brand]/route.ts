import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { brands } from '@/db/schema';
import { verifyWebhookHmac, webhookProductGid, webhookSecretFor } from '@/lib/shopify';
import { syncOneProduct } from '@/lib/services/catalog';
import { audit } from '@/lib/audit';

/**
 * Shopify calls this for products/create, products/update and products/delete.
 * The request is checked with the store's webhook secret; then the product is re-read from Shopify.
 */
export async function POST(req: Request, { params }: { params: Promise<{ brand: string }> }) {
  const slug = (await params).brand;
  const [brand] = await db.select().from(brands).where(eq(brands.slug, slug)).limit(1);
  const secret = brand ? webhookSecretFor(brand) : '';
  if (!brand || !secret) return new NextResponse('Unknown', { status: 404 });
  const raw = await req.text();
  if (!verifyWebhookHmac(raw, req.headers.get('x-shopify-hmac-sha256'), secret)) {
    return new NextResponse('Bad signature', { status: 401 });
  }
  const topic = req.headers.get('x-shopify-topic') ?? '';
  if (!/^products\/(create|update|delete)$/.test(topic)) return NextResponse.json({ ignored: topic });
  let body: { admin_graphql_api_id?: string; id?: number | string };
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse('Bad body', { status: 400 });
  }
  const gid = webhookProductGid(body);
  if (!gid) return new NextResponse('No product id', { status: 400 });
  try {
    const r = await syncOneProduct(brand, gid, topic === 'products/delete');
    await audit({ brandId: brand.id, action: `webhook_${topic.replace('/', '_')}`, entityType: 'product', entityId: gid, detail: r });
    return NextResponse.json({ ok: true });
  } catch (err) {
    // A 500 makes Shopify retry later; the nightly sync also catches anything missed.
    return new NextResponse((err as Error).message, { status: 500 });
  }
}
