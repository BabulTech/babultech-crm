import { supabaseAdmin } from "./supabase";
import { DEFAULT_AI_MODEL } from "./ai-models";

/**
 * AI settings and spend, read by the server before each AI call. Not server
 * actions: nothing here can be called from the browser.
 */
export interface AiSettings {
  summaryModel: string;
  briefModel: string;
  summaryEnabled: boolean;
  briefEnabled: boolean;
  monthlyLimitUsd: number | null;
  updatedAt: string | null;
}

/** Read by the AI features on every call, and by Settings → AI. */
export async function loadAiSettings(): Promise<AiSettings> {
  const { data } = await supabaseAdmin().from("ai_settings").select("*").eq("id", 1).maybeSingle();
  return {
    summaryModel: data?.summaryModel ?? DEFAULT_AI_MODEL,
    briefModel: data?.briefModel ?? DEFAULT_AI_MODEL,
    summaryEnabled: data?.summaryEnabled ?? true,
    briefEnabled: data?.briefEnabled ?? true,
    monthlyLimitUsd: data?.monthlyLimitUsd == null ? null : Number(data.monthlyLimitUsd),
    updatedAt: data?.updatedAt ?? null,
  };
}

/** Start of this month (UTC), for the monthly limit and totals. */
export function monthStart(d = new Date()) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
}

export async function monthSpendUsd(): Promise<number> {
  const { data } = await supabaseAdmin().from("ai_usage").select("\"costUsd\"").gte("createdAt", monthStart()).limit(100000);
  return (data ?? []).reduce((t, r) => t + Number(r.costUsd), 0);
}

