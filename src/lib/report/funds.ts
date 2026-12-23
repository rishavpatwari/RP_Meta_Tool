/** Ad account money: what's left, what's owed, the spending limit (idea from meta-ads-hub). Pure, unit-tested. */

export type AccountFunds = {
  name: string;
  currency: string;
  status: number | null;
  statusLabel: string;
  disableReason: string | null;
  isPrepay: boolean | null;
  /** prepaid: money left in the account, read from Meta's payment-method text */
  availableFunds: number | null;
  /** postpaid: spent but not yet charged */
  amountDue: number | null;
  amountSpent: number | null;
  spendCap: number | null;
  capLeft: number | null;
  paymentMethod: string | null;
};

export const ACCOUNT_STATUS: Record<number, string> = {
  1: 'Active', 2: 'Disabled', 3: 'Payment overdue', 7: 'Under risk review', 8: 'Pending settlement', 9: 'In grace period', 100: 'Closing', 101: 'Closed', 201: 'Active', 202: 'Closed'
};
export const DISABLE_REASON: Record<number, string> = {
  1: 'Ad policy (integrity) issue', 2: 'Intellectual property review', 3: 'Payment problem', 4: 'Account shut down', 5: 'Under review', 6: 'Business integrity review',
  7: 'Permanently closed', 8: 'Unused reseller account', 9: 'Unused account', 10: 'Umbrella account', 11: 'Business Manager policy issue', 12: 'Account details misrepresented', 13: 'Legal entity unshared', 14: 'Under review', 15: 'Account compromised'
};

/** "Available balance (₹2,345.67 INR)" → 2345.67; handles Indian grouping (1,23,456.00). */
export function parseAvailable(display: string | null | undefined): number | null {
  if (!display || !/balance|funds|available|remaining/i.test(display)) return null;
  const near = display.match(/(?:[₹$€£¥]|Rs\.?|INR|USD)\s*(-?\d[\d,]*(?:\.\d+)?)/i);
  const all = display.match(/(-?\d[\d,]*(?:\.\d+)?)/g);
  const raw = near ? near[1] : all?.[all.length - 1];
  if (!raw) return null;
  const n = Number(raw.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Meta's ad account fields (money in paise) to the funds view. */
export function fundsFromMeta(j: Record<string, unknown>, fallbackName: string): AccountFunds {
  const money = (v: unknown) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : r2(Number(v) / 100));
  const status = j.account_status === undefined ? null : Number(j.account_status);
  const reason = Number(j.disable_reason ?? 0);
  const display = ((j.funding_source_details as { display_string?: string } | undefined)?.display_string ?? null) || null;
  const isPrepay = typeof j.is_prepay_account === 'boolean' ? j.is_prepay_account : null;
  const spent = money(j.amount_spent);
  const capRaw = money(j.spend_cap);
  const cap = capRaw && capRaw > 0 ? capRaw : null;
  return {
    name: (j.name as string) || fallbackName,
    currency: (j.currency as string) || 'INR',
    status,
    statusLabel: status === null ? 'Unknown' : ACCOUNT_STATUS[status] ?? `Status ${status}`,
    disableReason: reason ? DISABLE_REASON[reason] ?? `Reason ${reason}` : null,
    isPrepay,
    availableFunds: isPrepay === false ? null : parseAvailable(display),
    amountDue: isPrepay ? null : money(j.balance),
    amountSpent: spent,
    spendCap: cap,
    capLeft: cap !== null && spent !== null ? r2(Math.max(0, cap - spent)) : null,
    paymentMethod: display
  };
}
