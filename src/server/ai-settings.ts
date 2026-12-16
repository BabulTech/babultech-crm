"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase";
import { PERMISSIONS, authorize } from "@/lib/authz";
import { AI_MODELS } from "@/lib/ai-models";
import { monthStart } from "@/lib/ai-runtime";
import type { ActionResult } from "./partners";

const modelId = z.enum(AI_MODELS.map((m) => m.id) as [string, ...string[]]);
const settingsSchema = z.object({
  summaryModel: modelId,
  briefModel: modelId,
  summaryEnabled: z.boolean(),
  briefEnabled: z.boolean(),
  monthlyLimitUsd: z.number().min(0).max(100000).nullable(),
});

export async function saveAiSettings(input: z.input<typeof settingsSchema>): Promise<ActionResult> {
  const auth = await authorize(PERMISSIONS.ADMIN);
  if (!auth.ok) return auth;
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the AI settings: choose a model and a limit of 0 or more." };
  const { error } = await supabaseAdmin().from("ai_settings").upsert({ id: 1, ...parsed.data, updatedAt: new Date().toISOString(), updatedById: auth.user.id });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/settings/ai");
  return { ok: true, data: undefined };
}

export interface AiUsageReport {
  month: { calls: number; failed: number; input: number; output: number; cost: number };
  byUser: { name: string; calls: number; cost: number }[];
  byFeature: { feature: string; calls: number; cost: number }[];
  byModel: { model: string; calls: number; input: number; output: number; cost: number }[];
  byMonth: { month: string; calls: number; cost: number }[];
  recent: { at: string; user: string | null; feature: string; model: string; input: number; output: number; cost: number; ms: number | null; success: boolean; error: string | null }[];
}

/** Usage for Settings → AI: this month, by person / feature / model, six months, recent calls. */
export async function getAiUsage(): Promise<AiUsageReport | null> {
  const auth = await authorize(PERMISSIONS.ADMIN);
  if (!auth.ok) return null;
  const now = new Date();
  const sixAgo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1)).toISOString();
  const { data } = await supabaseAdmin().from("ai_usage")
    .select("\"createdAt\", feature, model, \"inputTokens\", \"outputTokens\", \"costUsd\", \"durationMs\", success, error, user:app_user ( \"fullName\" )")
    .gte("createdAt", sixAgo).order("createdAt", { ascending: false }).limit(50000);
  const rows = (data ?? []).map((r) => ({
    at: String(r.createdAt), user: ((Array.isArray(r.user) ? r.user[0] : r.user) as { fullName?: string } | null)?.fullName ?? null,
    feature: String(r.feature), model: String(r.model), input: Number(r.inputTokens), output: Number(r.outputTokens),
    cost: Number(r.costUsd), ms: r.durationMs ?? null, success: Boolean(r.success), error: r.error ?? null,
  }));
  const start = monthStart(now);
  const thisMonth = rows.filter((r) => r.at >= start);
  const group = <K extends string>(list: typeof rows, key: (r: (typeof rows)[number]) => K) => {
    const m = new Map<K, { calls: number; input: number; output: number; cost: number }>();
    for (const r of list) {
      const g = m.get(key(r)) ?? { calls: 0, input: 0, output: 0, cost: 0 };
      g.calls++; g.input += r.input; g.output += r.output; g.cost += r.cost;
      m.set(key(r), g);
    }
    return [...m.entries()].sort((a, b) => b[1].cost - a[1].cost);
  };
  return {
    month: {
      calls: thisMonth.length, failed: thisMonth.filter((r) => !r.success).length,
      input: thisMonth.reduce((t, r) => t + r.input, 0), output: thisMonth.reduce((t, r) => t + r.output, 0),
      cost: thisMonth.reduce((t, r) => t + r.cost, 0),
    },
    byUser: group(thisMonth, (r) => r.user ?? "Unknown").map(([name, g]) => ({ name, calls: g.calls, cost: g.cost })),
    byFeature: group(thisMonth, (r) => r.feature).map(([feature, g]) => ({ feature, calls: g.calls, cost: g.cost })),
    byModel: group(thisMonth, (r) => r.model).map(([model, g]) => ({ model, ...g })),
    byMonth: group(rows, (r) => r.at.slice(0, 7)).map(([month, g]) => ({ month, calls: g.calls, cost: g.cost })).sort((a, b) => b.month.localeCompare(a.month)),
    recent: rows.slice(0, 50),
  };
}
