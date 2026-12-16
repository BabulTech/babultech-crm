"use server";

import Anthropic from "@anthropic-ai/sdk";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase";
import { aiCost, aiModel, DEFAULT_AI_MODEL, type AiFeature } from "@/lib/ai-models";
import { loadAiSettings, monthSpendUsd } from "@/lib/ai-runtime";
import { PERMISSIONS, can, requireUser } from "@/lib/authz";
import { getLearningSummary, type LearningFilter, type LearningNote, type LearningSummary } from "./prospect-learning";
import type { ActionResult } from "./partners";

/**
 * AI briefings for sales agents, written by Claude from the outreach notes,
 * key points and lost reasons. Only business names and what agents wrote are
 * sent: no phone numbers or email addresses.
 */

const SYSTEM = `You help sales agents at a software company prepare for calls with prospects (small businesses).
You are given notes that agents wrote after calls, replies and meetings: topics discussed, the prospect's needs,
objections, agreed next steps, the mood of the conversation, key points about each business, and why lost
prospects were lost.

Write a short, practical briefing in plain English for a busy sales agent. Use Markdown headings and bullet points.
Base every point on the notes given: do not invent facts, numbers or prospects. When the notes are thin, say so
briefly and suggest what agents should start noting. Name prospects only when it helps the agent.`;

function client() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  return new Anthropic();
}

const clip = (s: string | null | undefined, n = 600) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : "");

function noteLine(n: LearningNote) {
  return [
    `  - ${n.occurredAt.slice(0, 10)} ${n.type.replace(/_/g, " ").toLowerCase()}${n.actor ? ` by ${n.actor}` : ""}`,
    n.topics.length ? `discussed: ${n.topics.join(", ")}` : "",
    n.sentiment ? `mood: ${n.sentiment.toLowerCase()}` : "",
    n.needs ? `needs: ${clip(n.needs)}` : "",
    n.objections ? `objections: ${clip(n.objections)}` : "",
    n.nextStep ? `next step: ${clip(n.nextStep, 300)}` : "",
    n.content && n.type !== "STATUS_CHANGED" ? `note: ${clip(n.content)}` : "",
    n.lostReason ? `lost reason: ${n.lostReason}` : "",
    n.lesson ? `do differently: ${clip(n.lesson)}` : "",
  ].filter(Boolean).join("; ");
}

function describe(s: LearningSummary) {
  const lines: string[] = [];
  lines.push(`Prospects in this view: ${s.total} (details below for ${s.prospects.length}).`);
  if (s.topics.length) lines.push(`Topics (prospects / of those reached a meeting or won): ${s.topics.map((t) => `${t.topic} ${t.prospects}/${t.reachedMeeting}`).join(", ")}.`);
  if (s.lostReasons.length) lines.push(`Lost reasons: ${s.lostReasons.map((r) => `${r.reason} ${r.count}`).join(", ")}.`);
  lines.push(`Moods noted: positive ${s.sentiment.POSITIVE}, neutral ${s.sentiment.NEUTRAL}, negative ${s.sentiment.NEGATIVE}.`);
  lines.push("", "Prospects:");
  for (const p of s.prospects) {
    const keys = Object.entries(p.keyPoints ?? {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${clip(String(v), 300)}`);
    if (!keys.length && !p.notes.length && !p.lostReason) continue;
    lines.push(`- ${p.businessName}${p.industry ? ` (${p.industry})` : ""}, status ${p.status}${p.lostReason ? `, lost: ${p.lostReason}${p.lostLesson ? ` (${clip(p.lostLesson, 300)})` : ""}` : ""}`);
    if (keys.length) lines.push(`  key points: ${keys.join("; ")}`);
    for (const n of p.notes.slice(0, 6)) lines.push(noteLine(n));
  }
  return lines.join("\n");
}

/** Before a call: is the feature on, and is the month's limit reached? */
async function gate(feature: AiFeature): Promise<{ ok: true; model: string } | { ok: false; error: string }> {
  const s = await loadAiSettings();
  const on = feature === "summary" ? s.summaryEnabled : s.briefEnabled;
  if (!on) return { ok: false, error: "This AI feature is switched off. An administrator can turn it on in Settings → AI." };
  if (s.monthlyLimitUsd !== null && (await monthSpendUsd()) >= s.monthlyLimitUsd) {
    return { ok: false, error: "This month's AI spending limit has been reached. An administrator can raise it in Settings → AI." };
  }
  const chosen = feature === "summary" ? s.summaryModel : s.briefModel;
  return { ok: true, model: aiModel(chosen) ? chosen : DEFAULT_AI_MODEL };
}

/** Every call is logged with its tokens and estimated cost, for Settings → AI. */
async function logUsage(entry: { userId: string; feature: AiFeature; model: string; usage?: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | null; ms: number; error?: string | null }) {
  const u = entry.usage ?? {};
  const t = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 };
  await supabaseAdmin().from("ai_usage").insert({
    userId: entry.userId, feature: entry.feature, model: entry.model,
    inputTokens: t.input, outputTokens: t.output, cacheReadTokens: t.cacheRead, cacheWriteTokens: t.cacheWrite,
    costUsd: aiCost(entry.model, t), durationMs: entry.ms, success: !entry.error, error: entry.error ?? null,
  });
}

async function ask(feature: AiFeature, userId: string, prompt: string): Promise<ActionResult<{ text: string }>> {
  const c = client();
  if (!c) return { ok: false, error: "The AI summary is not set up on this server (ANTHROPIC_API_KEY)." };
  const g = await gate(feature);
  if (!g.ok) return g;
  const model = g.model;
  const started = Date.now();
  try {
    // Streamed so a long answer does not hit a request timeout. Sonnet and Opus
    // get server-side fallbacks (a declined request is retried on another
    // model); Haiku has none.
    const fallback = aiModel(model)?.fallback ?? false;
    const message = await c.beta.messages.stream({
      model,
      max_tokens: 16000,
      ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      output_config: { effort: "medium" },
      system: SYSTEM,
      messages: [{ role: "user", content: prompt }],
    }).finalMessage();
    const refused = message.stop_reason === "refusal";
    const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
    const error = refused ? "Declined by the model" : !text ? "Empty answer" : null;
    await logUsage({ userId, feature, model: message.model || model, usage: message.usage, ms: Date.now() - started, error });
    if (refused) return { ok: false, error: "The AI could not write this summary. Try fewer prospects or different filters." };
    if (!text) return { ok: false, error: "The AI returned an empty summary. Please try again." };
    return { ok: true, data: { text } };
  } catch (err) {
    const message = err instanceof Anthropic.AuthenticationError ? "The AI key was refused. Check ANTHROPIC_API_KEY in Vercel."
      : err instanceof Anthropic.RateLimitError ? "The AI is busy right now. Please try again in a minute."
      : err instanceof Anthropic.APIError ? `The AI service returned an error (${err.status ?? "unknown"}). Please try again.`
      : "Could not reach the AI service. Please try again.";
    await logUsage({ userId, feature, model, ms: Date.now() - started, error: message }).catch(() => undefined);
    return { ok: false, error: message };
  }
}

/** A briefing for the prospects on the Summary page, with its filters. */
export async function aiLearningSummary(filter: LearningFilter): Promise<ActionResult<{ text: string }>> {
  const me = await requireUser();
  if (!can(me, PERMISSIONS.PROSPECT_READ) && !can(me, PERMISSIONS.PROSPECT_WRITE)) return { ok: false, error: "You do not have access to prospects." };
  const s = await getLearningSummary(filter);
  if (!s.prospects.some((p) => p.notes.length || p.lostReason || Object.values(p.keyPoints ?? {}).some(Boolean))) {
    return { ok: false, error: "These prospects have no notes, key points or lost reasons yet, so there is nothing to summarise." };
  }
  return ask("summary", me.id, `Here are our outreach notes for a group of prospects.

${describe(s)}

Write a briefing with these sections:
1. What prospects like these care about (needs that come up again and again)
2. Objections to be ready for, each with a suggested answer
3. What worked (what was discussed with prospects who reached a meeting or were won)
4. Why we lost, and what to do differently
5. Be ready for: a short checklist for the next call`);
}

/** A briefing before calling one prospect: its own history, and lessons from similar prospects. */
export async function aiBriefProspect(prospectId: string): Promise<ActionResult<{ text: string }>> {
  const me = await requireUser();
  if (!can(me, PERMISSIONS.PROSPECT_READ) && !can(me, PERMISSIONS.PROSPECT_WRITE)) return { ok: false, error: "You do not have access to prospects." };
  const db = await supabaseServer();
  const { data: p } = await db.from("prospect").select("\"businessName\", industry, city, region, \"keyPoints\"").eq("id", prospectId).maybeSingle();
  if (!p) return { ok: false, error: "Prospect not found." };
  const [{ data: acts }, { data: entries }] = await Promise.all([
    db.from("prospect_activity")
      .select("type, \"occurredAt\", topics, needs, objections, \"nextStep\", sentiment, content, \"lostReason\", lesson, actor:app_user ( fullName )")
      .eq("prospectId", prospectId).order("occurredAt", { ascending: false }).limit(40),
    db.from("prospect_campaign_entry").select("status, priority, \"touchCount\", \"lastContactedAt\", campaign:prospect_campaign ( name )").eq("prospectId", prospectId),
  ]);
  const own = (acts ?? []).map((a) => noteLine({
    type: a.type, occurredAt: a.occurredAt, actor: ((Array.isArray(a.actor) ? a.actor[0] : a.actor) as { fullName?: string } | null)?.fullName ?? null,
    topics: (a.topics ?? []) as string[], needs: a.needs, objections: a.objections, nextStep: a.nextStep, sentiment: a.sentiment,
    content: a.content, lostReason: a.lostReason, lesson: a.lesson,
  }));
  const keys = Object.entries((p.keyPoints ?? {}) as Record<string, string>).filter(([, v]) => v).map(([k, v]) => `${k}: ${clip(v, 400)}`);
  const similar = p.industry ? await getLearningSummary({ scope: "all", industry: p.industry }) : null;
  const others = similar ? { ...similar, prospects: similar.prospects.filter((x) => x.prospectId !== prospectId).slice(0, 40) } : null;

  return ask("brief", me.id, `I am about to contact this prospect.

Business: ${p.businessName}${p.industry ? `, ${p.industry}` : ""}${p.city || p.region ? `, ${[p.city, p.region].filter(Boolean).join(", ")}` : ""}
Campaigns: ${(entries ?? []).map((e) => `${((Array.isArray(e.campaign) ? e.campaign[0] : e.campaign) as { name?: string } | null)?.name ?? "campaign"}: status ${e.status}, ${e.touchCount} touches${e.priority ? `, priority ${e.priority}` : ""}`).join("; ") || "none"}
Key points: ${keys.join("; ") || "none yet"}
History with this prospect (newest first):
${own.join("\n") || "  nothing logged yet"}

${others && others.prospects.length ? `Notes from similar prospects (${p.industry}):\n${describe(others)}` : "No notes from similar prospects yet."}

Write a briefing with these sections:
1. Where we stand with this prospect (a few lines)
2. What they care about and what to avoid
3. Lessons from similar prospects
4. Suggested opening and three questions to ask
5. Objections to expect, each with a suggested answer`);
}
