// The total Jev spend cap, as typed on the command line or set in the environment.

export const MAX_CAP_USD = 10;

/** Cap in US dollars. Not set = $10, over $10 = $10. Anything but a number of zero or more is an error: a NaN cap would never stop a call. */
export function parseCapUsd(raw: string | undefined, from: string): number {
  if (raw === undefined) return MAX_CAP_USD;
  const usd = raw.trim() === "" ? NaN : Number(raw);
  if (!Number.isFinite(usd) || usd < 0) throw new Error(`${from} must be a number of US dollars, zero or more (got "${raw}")`);
  return Math.min(MAX_CAP_USD, usd);
}
