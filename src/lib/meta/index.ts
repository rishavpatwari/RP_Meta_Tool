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
export function liveAllowed(account: Account): boolean {
  return process.env.META_LIVE_ENABLED === '1' && !!account?.tokenEnv && !!process.env[account.tokenEnv];
}

/**
 * Reading numbers (dashboard, funds, access check) needs only the account's token on the server.
 * It never changes anything in Meta, so it doesn't wait for META_LIVE_ENABLED.
 */
export function readAllowed(account: Account): boolean {
  return !!account?.tokenEnv && !!process.env[account.tokenEnv];
}

export function providerFor(mode: 'demo' | 'live'): AdsProvider {
  return mode === 'live' ? new LiveProvider() : new DemoProvider();
}

export function accountCtx(brand: BrandMeta, account: Account, mode: 'demo' | 'live'): AccountCtx {
  return {
    accountId: account?.metaAccountId ?? 'demo',
    token: mode === 'live' && account?.tokenEnv ? (process.env[account.tokenEnv] ?? null) : null,
    pageId: brand.facebookPageId ?? (mode === 'demo' ? 'demo_page' : null),
    instagramId: brand.instagramId,
    pixelId: brand.pixelId ?? (mode === 'demo' ? 'demo_pixel' : null)
  };
}
