'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  ['', 'Overview'],
  ['/products', 'Products'],
  ['/inbox', 'Inbox'],
  ['/assets', 'Assets'],
  ['/copy', 'Copy'],
  ['/review', 'Review'],
  ['/launch', 'Launch'],
  ['/dashboard', 'Dashboard'],
  ['/settings', 'Settings']
] as const;

export function BrandTabs({ slug }: { slug: string }) {
  const path = usePathname();
  const base = `/b/${slug}`;
  const rest = path.startsWith(base) ? path.slice(base.length) : '';
  const active = TABS.slice(1).find(([p]) => rest.startsWith(p))?.[0] ?? '';
  return (
    <nav className="tabs">
      {TABS.map(([p, label]) => (
        <Link key={p} href={`${base}${p}`} className={active === p ? 'on' : ''}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
