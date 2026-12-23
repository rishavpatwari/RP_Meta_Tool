import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db';
import { brands } from '../src/db/schema';
import { syncBrandCatalog } from '../src/lib/services/catalog';

/** npm run sync:shopify -- akshayaveda   (no argument = every connected brand) */
async function main() {
  const slug = process.argv[2];
  const list = slug ? await db.select().from(brands).where(eq(brands.slug, slug)) : await db.select().from(brands);
  for (const b of list) {
    try {
      const c = await syncBrandCatalog(b);
      console.log(`${b.name}: ${c.seen} read, ${c.created} new, ${c.updated} updated, ${c.removed} no longer in Shopify`);
    } catch (err) {
      console.log(`${b.name}: ${(err as Error).message}`);
    }
  }
  await pool.end();
}

main();
