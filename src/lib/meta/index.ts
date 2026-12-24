import { DemoProvider } from './demo';
import { LiveProvider } from './live';
import type { AccountCtx, AdsProvider } from './types';

export * from './types';

type BrandMeta = { facebookPageId: string | null; instagramId: string | null; pixelId: string | null };
type Account = { metaAccountId: string; tokenEnv: string | null } | null;

/**
 * Live Meta is used only when ALL of these hold, so nothing reaches Meta by accident:
 *  - META_LIVE_ENABLED=1 on the server
 *  - the launch picked an ad account whose token name is found on the server
 * Otherwise the launch runs against the demo account.
 */
/** Reads a token from the server's settings, dropping stray spaces, line breaks and quotes around it. */
export function tokenFrom(name: string | null | undefined): string | null {
  if (!name) return null;
  const raw = process.env[name];
  if (!raw) return null;
  const t = raw.trim().replace(/^['"]+|['"]+$/g, '').trim();
  return t || null;
}

/** Plain-words problem with the token's shape, without ever showing the token. */
export function tokenShapeProblem(token: string): string | null {
  if (/\s/.test(token)) return 'The saved token has a space or line break inside it. Save it again with the hidden prompt.';
  if (/^\d+$/.test(token)) return 'The saved token is only digits, so it looks like an app ID or account ID, not an access token. Save the token itself again.';
  if (/^[0-9a-f]{32}$/i.test(token)) return 'The saved token looks like an app secret, not an access token. Save the token itself again.';
  if (token.includes('|')) return 'The saved token looks like an app token (app ID|secret), not a system user token. Save the system user token again.';
  if (!token.startsWith('EA')) return 'The saved token does not look like a Meta access token (those start with "EA"). Save the system user token again.';
  return null;
}

export function liveAllowed(account: Account): boolean {
  return process.env.META_LIVE_ENABLED === '1' && !!tokenFrom(account?.tokenEnv);
}

/**
 * Reading numbers (dashboard, funds, access check) needs only the account's token on the server.
 * It never changes anything in Meta, so it doesn't wait for META_LIVE_ENABLED.
 */
export function readAllowed(account: Account): boolean {
  return !!tokenFrom(account?.tokenEnv);
}

export function providerFor(mode: 'demo' | 'live'): AdsProvider {
  return mode === 'live' ? new LiveProvider() : new DemoProvider();
}

export function accountCtx(brand: BrandMeta, account: Account, mode: 'demo' | 'live'): AccountCtx {
  return {
    accountId: account?.metaAccountId ?? 'demo',
    token: mode === 'live' ? tokenFrom(account?.tokenEnv) : null,
    pageId: brand.facebookPageId ?? (mode === 'demo' ? 'demo_page' : null),
    instagramId: brand.instagramId,
    pixelId: brand.pixelId ?? (mode === 'demo' ? 'demo_pixel' : null)
  };
}
