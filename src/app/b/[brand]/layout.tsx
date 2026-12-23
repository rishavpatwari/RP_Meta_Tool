import { requireBrand } from '@/lib/auth';
import { TopBar } from '@/components/ui';
import { BrandTabs } from '@/components/tabs';

export const dynamic = 'force-dynamic';

export default async function BrandLayout({ children, params }: { children: React.ReactNode; params: Promise<{ brand: string }> }) {
  const { brand: slug } = await params;
  const { user, brand } = await requireBrand(slug);
  return (
    <>
      <TopBar user={user} currentSlug={brand.slug} />
      <BrandTabs slug={brand.slug} />
      <main>{children}</main>
    </>
  );
}
