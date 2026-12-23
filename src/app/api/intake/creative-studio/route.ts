import { NextResponse } from 'next/server';
import { intakeSchema, verifyIntake } from '@/lib/intake';
import { receiveFromStudio } from '@/lib/services/inbox';

/**
 * Ad Creative Studio posts finished images here. Each lands in the product's
 * "New from Creative Studio" inbox; nothing reaches the asset library until someone accepts it.
 * Spec: docs/CREATIVE-STUDIO-INTAKE.md
 */
export async function POST(req: Request) {
  const secret = process.env.CREATIVE_STUDIO_SECRET ?? '';
  if (secret.length < 32) return new NextResponse('Not found', { status: 404 });
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > 30 * 1024 * 1024) return NextResponse.json({ error: 'Body too large' }, { status: 413 });
  const raw = await req.text();
  const check = verifyIntake({ secret, timestamp: req.headers.get('x-rpm-timestamp'), signature: req.headers.get('x-rpm-signature'), rawBody: raw });
  if (!check.ok) return NextResponse.json({ error: check.reason }, { status: 401 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Body is not JSON' }, { status: 400 });
  }
  const parsed = intakeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map(i => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') }, { status: 400 });
  }
  try {
    const r = await receiveFromStudio(parsed.data);
    return NextResponse.json(r, { status: r.duplicate ? 200 : 201 });
  } catch (err) {
    const status = (err as { status?: number }).status ?? 400;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
}
