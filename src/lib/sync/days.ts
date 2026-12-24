/** Hourly rows are kept 30 days, breakdowns 90; day-by-day rows are kept for good. */
export const KEEP_HOURLY_DAYS = 30;
export const KEEP_BREAKDOWN_DAYS = 90;

const IST = 330 * 60_000;
/** Today (or a given moment) as YYYY-MM-DD in India time. */
export const istDay = (d = new Date()) => new Date(d.getTime() + IST).toISOString().slice(0, 10);
export const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
