// Channel names and labels only: no database import, so browser-side components can use them.

/** How an application came about. Referrals convert several times better than cold applications, so the app records it. */
export const CHANNELS = ["cold", "referral", "recruiter_inbound", "agency", "direct"] as const;
export type Channel = (typeof CHANNELS)[number];

export const CHANNEL_LABEL: Record<Channel, string> = {
  cold: "Cold (applied to a posting)",
  referral: "Referral",
  recruiter_inbound: "Recruiter approached me",
  agency: "Agency",
  direct: "Messaged the hiring manager",
};

/** Short names for tables and badges. */
export const CHANNEL_SHORT: Record<Channel, string> = {
  cold: "Cold",
  referral: "Referral",
  recruiter_inbound: "Recruiter inbound",
  agency: "Agency",
  direct: "Direct",
};

export function isChannel(v: unknown): v is Channel {
  return typeof v === "string" && (CHANNELS as readonly string[]).includes(v);
}

/** Unknown or missing values read as "cold" (the default of the column). */
export const asChannel = (v: unknown): Channel => (isChannel(v) ? v : "cold");

/** Everything except a cold application skips the per-company limits: a person is vouching for you or asked for you. */
export function skipsCompanyRules(channel: Channel): boolean {
  return channel !== "cold";
}
