import Link from 'next/link';
import { and, asc, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, brandAdAccounts, copyVariants, interestGroups, products } from '@/db/schema';
import { canEdit, requireBrand } from '@/lib/auth';
import { IN_REGION_KEYS, liveAllowed } from '@/lib/meta';
import { QuickLaunch } from '@/components/quick-launch';
import { cleanItems, normalizeSettings } from '@/lib/launch/settings';

export default async function NewLaunchPage({ params }: { params: Promise<{ brand: string }> }) {
  const { brand, role } = await requireBrand((await params).brand);
  if (!canEdit(role)) return <p className="muted">Your role can only view launches.</p>;
  const [prods, copies, groups, accounts] = await Promise.all([
    db
      .select({ id: products.id, title: products.title, image: products.featuredImageUrl, url: products.onlineUrl, advertise: products.advertise })
      .from(products)
      .where(and(eq(products.brandId, brand.id), isNull(products.removedAt)))
      .orderBy(desc(products.advertise), asc(products.title)),
    db
      .select({ id: copyVariants.id, productId: copyVariants.productId, language: copyVariants.language, headline: copyVariants.headline, primaryText: copyVariants.primaryText })
      .from(copyVariants)
      .where(and(eq(copyVariants.brandId, brand.id), inArray(copyVariants.status, ['approved', 'live'])))
      .orderBy(desc(copyVariants.updatedAt)),
    db
      .select()
      .from(interestGroups)
      .where(and(eq(interestGroups.active, true), or(isNull(interestGroups.brandId), eq(interestGroups.brandId, brand.id))))
      .orderBy(asc(interestGroups.name)),
    db
      .select({ a: adAccounts })
      .from(brandAdAccounts)
      .innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId))
      .where(eq(brandAdAccounts.brandId, brand.id))
  ]);
  return (
    <>
      <p className="small"><Link href={`/b/${brand.slug}/launch`}>Launch</Link> /</p>
      <h1>New campaign</h1>
      <p className="muted small">Pick the product, drop the folder of creatives, choose interests per ad set, then create. Everything is created paused.</p>
      <QuickLaunch
        brand={brand.slug}
        brandCode={brand.code}
        products={prods.map(p => ({ id: p.id, title: p.title, image: p.image, hasLink: !!p.url && /^https:\/\//.test(p.url) }))}
        copies={copies}
        groups={groups.map(g => ({ id: g.id, name: g.name, keywords: g.keywords, own: !!g.brandId, items: cleanItems(g.items) }))}
        accounts={accounts.map(({ a }) => ({ id: a.id, name: a.name, live: liveAllowed(a) }))}
        languages={brand.languages.length ? brand.languages : ['English', 'Hindi']}
        states={Object.keys(IN_REGION_KEYS).sort()}
        defaults={normalizeSettings(brand.launchDefaults)}
        isAdmin={role === 'admin'}
      />
    </>
  );
}
