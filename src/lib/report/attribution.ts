/**
 * Which brand a campaign belongs to, when brands share one Meta ad account
 * (Dr Nourish and AkshayaVeda do). Pure, unit-tested.
 *
 * In order:
 *  1. The Facebook Page (or Instagram account) its ads run from, when it is one brand's Page
 *  2. The campaign name starting with the brand's code, e.g. "AV | ..." (the tool names campaigns this way)
 *  3. The brand's name inside the campaign name, ignoring spaces and dots ("Dr. Nourish", "drnourish")
 * Anything left is "Not matched" and shown as such, never guessed.
 */

export type BrandKey = { id: string; code: string; name: string; pageId: string | null; instagramId: string | null };
export type AdPlacement = { adId: string; adsetId: string; campaignId: string; pageId: string | null; instagramId: string | null };

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function brandByPage(p: { pageId: string | null; instagramId: string | null }, brands: BrandKey[]): string | null {
  const hits = brands.filter(b => (p.pageId && b.pageId === p.pageId) || (p.instagramId && b.instagramId === p.instagramId));
  return hits.length === 1 ? hits[0].id : null;
}

export function brandByName(name: string, brands: BrandKey[]): string | null {
  const upper = name.trim().toUpperCase();
  const byCode = brands.filter(b => b.code && (upper.startsWith(`${b.code.toUpperCase()} |`) || upper.startsWith(`${b.code.toUpperCase()} `) || upper.startsWith(`${b.code.toUpperCase()}_`) || upper.startsWith(`${b.code.toUpperCase()}-`)));
  if (byCode.length === 1) return byCode[0].id;
  const s = squash(name);
  const byName = brands.filter(b => squash(b.name).length >= 4 && s.includes(squash(b.name)));
  return byName.length === 1 ? byName[0].id : null;
}

/** Brand for every campaign, ad set and ad id in the lists. Missing = not matched. */
export function attribute(
  campaigns: Array<{ id: string; name: string }>,
  placements: AdPlacement[],
  brands: BrandKey[]
): { campaign: Map<string, string | null>; adset: Map<string, string | null>; ad: Map<string, string | null> } {
  const campaign = new Map<string, string | null>();
  const adset = new Map<string, string | null>();
  const ad = new Map<string, string | null>();
  const votes = new Map<string, Map<string, number>>();
  const adsetVotes = new Map<string, Map<string, number>>();
  const vote = (m: Map<string, Map<string, number>>, k: string, b: string) => {
    const inner = m.get(k) ?? new Map<string, number>();
    inner.set(b, (inner.get(b) ?? 0) + 1);
    m.set(k, inner);
  };
  for (const p of placements) {
    const b = brandByPage(p, brands);
    ad.set(p.adId, b);
    if (b) {
      vote(votes, p.campaignId, b);
      vote(adsetVotes, p.adsetId, b);
    }
  }
  const winner = (m?: Map<string, number>) => {
    if (!m || !m.size) return null;
    const sorted = [...m.entries()].sort((a, b) => b[1] - a[1]);
    return sorted.length > 1 && sorted[0][1] === sorted[1][1] ? null : sorted[0][0];
  };
  for (const c of campaigns) campaign.set(c.id, winner(votes.get(c.id)) ?? brandByName(c.name, brands));
  for (const p of placements) {
    if (!adset.has(p.adsetId)) adset.set(p.adsetId, winner(adsetVotes.get(p.adsetId)) ?? campaign.get(p.campaignId) ?? null);
    if (!ad.get(p.adId)) ad.set(p.adId, adset.get(p.adsetId) ?? campaign.get(p.campaignId) ?? null);
  }
  return { campaign, adset, ad };
}
