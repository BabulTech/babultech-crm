import { dayKeyIn, zonedInstant } from "./zoned-time";
import type { PicklistMap } from "./picklists";
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABELS } from "./prospect-outreach";
import { DEFAULT_STATUS_COLORS, isColor, type PicklistColor } from "./picklist-colors";

/**
 * A campaign list as the campaign page shows it: status, search, priority and
 * last contact. The same values travel in the page address, so the prospect
 * page's Previous / Next keep to the same list.
 */
export interface CampaignListFilter {
  status?: string | null;
  search?: string | null;
  /** A priority code, or "-" for no priority. */
  priority?: string | null;
  /** One of LAST_CONTACT_OPTIONS, or "range" with from / to (yyyy-mm-dd). */
  contact?: string | null;
  from?: string | null;
  to?: string | null;
}

/** Built-in priorities, used only if Settings → Prospect priority has not loaded. */
export const PROSPECT_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "IMPORTANT", "URGENT", "EMERGENCY"] as const;

/** Campaign statuses for server pages: Settings order, names and colours, else the built-in ones. */
export function campaignStatusOptions(map: PicklistMap): { value: string; label: string; color: PicklistColor | null }[] {
  const configured = map.prospect_campaign_status;
  const list = configured?.length ? configured : CAMPAIGN_STATUSES.map((s) => ({ value: s, label: CAMPAIGN_STATUS_LABELS[s], color: null }));
  return list.map((o) => ({ value: o.value, label: o.label, color: isColor(o.color) ? o.color : DEFAULT_STATUS_COLORS[o.value] ?? null }));
}

export const FILTER_KEYS = ["status", "search", "priority", "contact", "from", "to"] as const;

export const LAST_CONTACT_OPTIONS = [
  ["today", "Today"], ["yesterday", "Yesterday"],
  ["this_week", "This week"], ["last_week", "Last week"],
  ["this_month", "This month"], ["last_month", "Last month"],
  ["this_year", "This year"], ["last_year", "Last year"],
  ["never", "Never contacted"], ["range", "Custom range…"],
] as const;

export const LAST_CONTACT_LABELS: Record<string, string> = Object.fromEntries(LAST_CONTACT_OPTIONS);

/** Days count in Pakistan time. */
export const LIST_TIME_ZONE = "Asia/Karachi";

const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const isDay = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** The last-contact filter as instants: contacted in [from, to), or never. */
export function lastContactWindow(f: CampaignListFilter, now = new Date()): { from: string | null; to: string | null; never: boolean } {
  const none = { from: null, to: null, never: false };
  const c = f.contact;
  if (!c) return none;
  if (c === "never") return { ...none, never: true };
  const today = dayKeyIn(now, LIST_TIME_ZONE);
  const [y, m] = today.split("-").map(Number);
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday 0
  const pad = (n: number) => String(n).padStart(2, "0");
  let a: string | null = null, b: string | null = null; // days, b exclusive
  switch (c) {
    case "today": a = today; b = addDays(today, 1); break;
    case "yesterday": a = addDays(today, -1); b = today; break;
    case "this_week": a = addDays(today, -weekday); b = addDays(a, 7); break;
    case "last_week": b = addDays(today, -weekday); a = addDays(b, -7); break;
    case "this_month": a = `${y}-${pad(m)}-01`; b = m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`; break;
    case "last_month": b = `${y}-${pad(m)}-01`; a = m === 1 ? `${y - 1}-12-01` : `${y}-${pad(m - 1)}-01`; break;
    case "this_year": a = `${y}-01-01`; b = `${y + 1}-01-01`; break;
    case "last_year": a = `${y - 1}-01-01`; b = `${y}-01-01`; break;
    case "range":
      a = isDay(f.from) ? f.from : null;
      b = isDay(f.to) ? addDays(f.to, 1) : null;
      break;
    default: return none;
  }
  const at = (d: string | null) => (d ? zonedInstant(d, 0, LIST_TIME_ZONE).toISOString() : null);
  return { from: at(a), to: at(b), never: false };
}

/** The filter's database arguments, shared by the list and Previous / Next. */
export function filterArgs(f: CampaignListFilter) {
  const w = lastContactWindow(f);
  return {
    p_status: f.status || null,
    p_search: f.search?.trim() || null,
    p_priority: f.priority || null,
    p_from: w.from,
    p_to: w.to,
    p_never: w.never,
  };
}

/** Reads the filter from a page's search params. */
export function filterFromParams(q: Record<string, string | string[] | undefined>): CampaignListFilter {
  const one = (k: string) => { const v = q[k]; return (Array.isArray(v) ? v[0] : v) || null; };
  return { status: one("status"), search: one("search"), priority: one("priority"), contact: one("contact"), from: one("from"), to: one("to") };
}

/** The filter as address parameters (empty values left out). */
export function filterToParams(f: CampaignListFilter, extra: Record<string, string | null | undefined> = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  for (const k of FILTER_KEYS) {
    let v = f[k]?.toString() ?? "";
    if (k === "search") v = v.trim();
    if ((k === "from" || k === "to") && f.contact !== "range") v = "";
    if (v) p.set(k, v);
  }
  return p;
}
