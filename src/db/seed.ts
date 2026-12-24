import 'dotenv/config';
import { eq, isNull, sql } from 'drizzle-orm';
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

const ATTA_THEMES: Array<[string, string[]]> = [
  ['Rs6 Ki Roti', ['Healthy diet', 'Nutrition', 'Indian cuisine']],
  ['Sugar Spike Nahi', ['Whole grain', 'Low-carbohydrate diet', 'Healthy diet']],
  ['3 Roti 30g Protein', ['Protein', 'Bodybuilding', 'Dietary supplement']],
  ['Triple USP', []],
  ['Gym Wala Protein', ['Physical fitness', 'Gym', 'Weight training']],
  ['Weight Loss', ['Dieting', 'Healthy diet', 'Yoga']],
  ['Sugar Control', ['Millet', 'Whole grain', 'Organic food']],
  ['5kg Family Pack', ['Parenting', 'Cooking', 'Home cooking']],
  ['Andar Kya Hai', ['Organic food', 'Millet', 'Nutrition']],
  ['15% OFF', ['Online shopping', 'Coupons', 'Discounts']],
  ['Regular Atta Smarter', ['Cooking', 'Indian cuisine', 'Healthy diet']],
  ['Winning Protein Move', ['Running', 'Sports', 'Physical fitness']],
  ['Whey Comparison', ['Whey protein', 'Bodybuilding', 'Protein bar']],
  ['Science Proof', ['Nutrition', 'Health & wellness', 'Science']],
  ['Chalky Protein Shakes', ['Whey protein', 'Dietary supplement', 'Protein shake']]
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

  // Dr Nourish 30% atta themes and the interests the user chose for each (Dec 24, 2026).
  const [dn] = await db.select({ id: brands.id }).from(brands).where(eq(brands.slug, 'dr-nourish')).limit(1);
  if (dn) {
    const have = new Set((await db.select({ name: interestGroups.name }).from(interestGroups).where(eq(interestGroups.brandId, dn.id))).map(g => g.name.toLowerCase()));
    const add = ATTA_THEMES.filter(([name]) => !have.has(name.toLowerCase()));
    if (add.length) {
      await db.insert(interestGroups).values(add.map(([name, keywords]) => ({ brandId: dn.id, name, keywords, source: 'atta-themes', notes: 'Dr Nourish 30% atta launch, Dec 2026' })));
      console.log(`Added ${add.length} Dr Nourish atta interest groups.`);
    }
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
