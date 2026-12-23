import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { assets, brands, products } from '@/db/schema';
import { detectAspect, kindFromMime, mimeFromName, parseDriveCreativeName, readImageSize } from '../media';
import { assetKey, getStorage, sha256 } from '../storage';

type Brand = typeof brands.$inferSelect;

const MAX_BYTES = 200 * 1024 * 1024;

export type NewAssetInput = {
  brand: Brand;
  data: Buffer;
  fileName: string;
  mimeType?: string;
  title?: string;
  productId?: string | null;
  angle?: string | null;
  language?: string | null;
  source: 'shopify' | 'upload' | 'drive' | 'ai' | 'template' | 'creative-studio' | 'designer' | 'ugc';
  route?: string | null;
  externalRef?: string | null;
  notes?: string | null;
  userId?: string | null;
  parentId?: string | null;
};

/**
 * Stores a file once per brand (same bytes = same asset) and records it as a Draft.
 * Returns { asset, duplicate } so callers can tell the user when a file was already there.
 */
export async function createAsset(input: NewAssetInput) {
  const mimeType = input.mimeType && input.mimeType !== 'application/octet-stream' ? input.mimeType : mimeFromName(input.fileName);
  const kind = kindFromMime(mimeType);
  if (!kind) throw new Error(`${input.fileName}: only JPG, PNG, WebP, MP4, MOV and WebM files are supported`);
  if (input.data.length > MAX_BYTES) throw new Error(`${input.fileName}: larger than 200 MB`);

  const hash = sha256(input.data);
  const [existing] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.brandId, input.brand.id), eq(assets.sha256, hash)))
    .limit(1);
  if (existing) return { asset: existing, duplicate: true };

  const size = kind === 'image' ? readImageSize(input.data) : null;
  const key = assetKey(input.brand.slug, hash, input.fileName);
  await getStorage().put(key, input.data, mimeType);

  let version = 1;
  if (input.parentId) {
    const [parent] = await db.select({ version: assets.version }).from(assets).where(eq(assets.id, input.parentId)).limit(1);
    if (parent) version = parent.version + 1;
  }

  const [asset] = await db
    .insert(assets)
    .values({
      brandId: input.brand.id,
      productId: input.productId ?? null,
      title: (input.title || input.fileName).slice(0, 200),
      kind,
      storageKey: key,
      mimeType,
      bytes: input.data.length,
      width: size?.width ?? null,
      height: size?.height ?? null,
      aspect: detectAspect(size),
      angle: input.angle || null,
      language: input.language || null,
      route: input.route || null,
      source: input.source,
      status: 'draft',
      version,
      parentId: input.parentId ?? null,
      externalRef: input.externalRef ?? null,
      sha256: hash,
      notes: input.notes ?? null,
      createdBy: input.userId ?? null
    })
    .returning();
  return { asset, duplicate: false };
}

/** Copies a product's Shopify photos into the library as Draft assets (the real packshots). */
export async function importShopifyImages(brand: Brand, productId: string, userId: string | null) {
  const [p] = await db.select().from(products).where(and(eq(products.id, productId), eq(products.brandId, brand.id))).limit(1);
  if (!p) throw new Error('Product not found');
  let added = 0;
  let skipped = 0;
  for (const img of p.images) {
    const res = await fetch(img.url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) {
      skipped++;
      continue;
    }
    const data = Buffer.from(await res.arrayBuffer());
    const name = decodeURIComponent(new URL(img.url).pathname.split('/').pop() || 'image.jpg');
    const r = await createAsset({
      brand,
      data,
      fileName: name,
      mimeType: res.headers.get('content-type') ?? undefined,
      title: `${p.title} · Shopify photo`,
      productId: p.id,
      source: 'shopify',
      externalRef: img.id,
      userId
    });
    if (r.duplicate) skipped++;
    else added++;
  }
  return { added, skipped };
}

type DriveEntry = { id: string; name: string; mimeType: string };

async function listDriveFolder(folderId: string, apiKey: string): Promise<DriveEntry[]> {
  const out: DriveEntry[] = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,mimeType)&pageSize=1000&key=${encodeURIComponent(apiKey)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Google Drive answered ${res.status}. Is the folder shared as "anyone with the link"?`);
    const json = (await res.json()) as { files: DriveEntry[]; nextPageToken?: string };
    out.push(...json.files);
    pageToken = json.nextPageToken ?? '';
  } while (pageToken);
  return out;
}

export function parseDriveFolderId(raw: string): string {
  const s = String(raw || '').trim();
  return s.match(/\/folders\/([A-Za-z0-9_-]{10,})/)?.[1] ?? s.match(/[?&]id=([A-Za-z0-9_-]{10,})/)?.[1] ?? s;
}

/**
 * Imports creatives from a shared Drive folder laid out the old way (language subfolders, numbered files),
 * or from a flat folder. Subfolder names become the language tag; "N.1" / "N.2" names keep their number.
 */
export async function importDriveFolder(brand: Brand, folderRaw: string, opts: { productId: string | null; userId: string | null; maxFiles?: number }) {
  const apiKey = process.env.GOOGLE_DRIVE_API_KEY;
  if (!apiKey) throw new Error('GOOGLE_DRIVE_API_KEY is not set');
  const folderId = parseDriveFolderId(folderRaw);
  if (!/^[A-Za-z0-9_-]{10,}$/.test(folderId)) throw new Error('That does not look like a Drive folder link');
  const top = await listDriveFolder(folderId, apiKey);
  const files: Array<DriveEntry & { language: string | null }> = [];
  for (const e of top) {
    if (e.mimeType === 'application/vnd.google-apps.folder') {
      if (/^not[\s_-]*in[\s_-]*use$/i.test(e.name)) continue;
      for (const f of await listDriveFolder(e.id, apiKey)) {
        if (f.mimeType !== 'application/vnd.google-apps.folder') files.push({ ...f, language: e.name });
      }
    } else {
      files.push({ ...e, language: null });
    }
  }
  const media = files.filter(f => kindFromMime(f.mimeType || mimeFromName(f.name)));
  const limit = opts.maxFiles ?? 300;
  let added = 0;
  let skipped = 0;
  const errors: string[] = [];
  for (const f of media.slice(0, limit)) {
    try {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}?alt=media&key=${encodeURIComponent(apiKey)}`, {
        signal: AbortSignal.timeout(120_000)
      });
      if (!res.ok) throw new Error(`download ${res.status}`);
      const data = Buffer.from(await res.arrayBuffer());
      const nv = parseDriveCreativeName(f.name);
      const r = await createAsset({
        brand,
        data,
        fileName: f.name,
        mimeType: f.mimeType,
        title: nv ? `Drive #${nv.num}${nv.variant ? `.${nv.variant}` : ''}${f.language ? ` · ${f.language}` : ''}` : f.name,
        productId: opts.productId,
        language: f.language,
        source: 'drive',
        externalRef: f.id,
        userId: opts.userId
      });
      if (r.duplicate) skipped++;
      else added++;
    } catch (err) {
      errors.push(`${f.name}: ${(err as Error).message}`);
    }
  }
  return { found: media.length, added, skipped, errors, truncated: media.length > limit };
}
