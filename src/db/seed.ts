import 'dotenv/config';
import { isNull, sql } from 'drizzle-orm';
import { db, pool } from './index';
import { brands, interestGroups, users } from './schema';
import { hashPassword } from '../lib/passwords';
import groups from './data/interest-groups.json';

/**
 * Safe to run more than once: it only adds what is missing.
 *  - the three brands (Shopify and Meta details are filled in later in Settings)
 *  - the 36 interest groups carried over from meta-unified-studio, shared by all brands
 *  - a first admin login from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD when no user exists yet
 */
const BRANDS = [
  { slug: 'akshayaveda', name: 'AkshayaVeda', code: 'AV', languages: ['English', 'Hindi'] },
  { slug: 'dr-nourish', name: 'Dr Nourish', code: 'DN', languages: ['English', 'Hindi'] },
  { slug: 'pepzyde-plus', name: 'Pepzyde Plus', code: 'PZ', languages: ['English', 'Hindi'] }
];

async function main() {
  for (const b of BRANDS) {
    await db.insert(brands).values(b).onConflictDoNothing({ target: brands.slug });
  }

  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(interestGroups).where(isNull(interestGroups.brandId));
  if (n === 0) {
    await db.insert(interestGroups).values(
      (groups as Array<{ name: string; keywords: string[]; notes: string }>).map(g => ({
        brandId: null,
        name: g.name,
        keywords: g.keywords,
        notes: g.notes,
        source: 'meta-unified-studio'
      }))
    );
    console.log(`Added ${groups.length} shared interest groups.`);
  }

  const [{ u }] = await db.select({ u: sql<number>`count(*)::int` }).from(users);
  if (u === 0) {
    const email = process.env.SEED_ADMIN_EMAIL;
    const password = process.env.SEED_ADMIN_PASSWORD;
    if (!email || !password || password === 'change-me') {
      console.log('No users yet. Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD, then run the seed again.');
    } else {
      await db.insert(users).values({ email: email.toLowerCase(), name: 'Admin', passHash: hashPassword(password), isAdmin: true });
      console.log(`Created admin login ${email}.`);
    }
  }
  console.log('Seed done.');
  await pool.end();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
