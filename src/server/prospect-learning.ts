"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase";
import { PERMISSIONS, authorize, can, requireUser } from "@/lib/authz";
import { lastContactWindow } from "@/lib/campaign-filters";
import type { ActionResult } from "./partners";

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

// ---------------------------------------------------------------------------
// Key points: the lasting facts about a prospect.
// ---------------------------------------------------------------------------

const keyPointsSchema = z.object({
  decisionMaker: z.string().trim().max(500).optional().default(""),
  budget: z.string().trim().max(500).optional().default(""),
  needs: z.string().trim().max(2000).optional().default(""),
  competitor: z.string().trim().max(500).optional().default(""),
  avoid: z.string().trim().max(2000).optional().default(""),
  other: z.string().trim().max(2000).optional().default(""),
});
export type KeyPoints = z.infer<typeof keyPointsSchema>;

export async function saveKeyPoints(prospectId: string, input: Partial<KeyPoints>): Promise<ActionResult> {
  const auth = await authorize(PERMISSIONS.PROSPECT_WRITE);
  if (!auth.ok) return auth;
  const parsed = keyPointsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "One of the key points is too long." };
  const db = await supabaseServer();
  const { error } = await db.from("prospect").update({
    keyPoints: parsed.data, keyPointsUpdatedAt: new Date().toISOString(), keyPointsUpdatedById: auth.user.id,
  }).eq("id", prospectId);
  if (error) return { ok: false, error: /row-level security/i.test(error.message) ? "You cannot change this prospect." : error.message };
  revalidatePath(`/prospects/${prospectId}`);
  return { ok: true, data: undefined };
}

// ---------------------------------------------------------------------------
// Summary: what was discussed, what worked and why prospects were lost.
// ---------------------------------------------------------------------------

export interface LearningFilter {
  scope?: "mine" | "all";
  campaignId?: string | null;
  status?: string | null;
  industry?: string | null;
  priority?: string | null;
  contact?: string | null;
  from?: string | null;
  to?: string | null;
}

export interface LearningNote {
  type: string; occurredAt: string; actor: string | null; topics: string[]; needs: string | null; objections: string | null;
  nextStep: string | null; sentiment: string | null; content: string | null; lostReason: string | null; lesson: string | null;
}

export interface LearningProspect {
  prospectId: string; businessName: string; industry: string | null; campaign: string | null; status: string; priority: string | null;
  lostReason: string | null; lostLesson: string | null; lastContactedAt: string | null; keyPoints: Partial<KeyPoints>; notes: LearningNote[];
}

export interface LearningSummary {
  total: number;
  shown: number;
  topics: { topic: string; prospects: number; reachedMeeting: number }[];
  lostReasons: { reason: string; count: number }[];
  sentiment: { POSITIVE: number; NEUTRAL: number; NEGATIVE: number };
  objections: { text: string; businessName: string; prospectId: string; at: string }[];
  lessons: { text: string; reason: string | null; businessName: string; prospectId: string }[];
  prospects: LearningProspect[];
  industries: string[];
}

const PROGRESSED = ["interested_meeting", "won"];
const MAX_ENTRIES = 2000;
const SHOW = 100;

export async function getLearningSummary(f: LearningFilter): Promise<LearningSummary> {
  const me = await requireUser();
  if (!can(me, PERMISSIONS.PROSPECT_READ) && !can(me, PERMISSIONS.PROSPECT_WRITE)) throw new Error("You do not have access to prospects.");
  const db = await supabaseServer();

  let q = db.from("prospect_campaign_entry")
    .select("\"prospectId\", status, priority, \"lostReason\", \"lostLesson\", \"lastContactedAt\", campaign:prospect_campaign ( name ), prospect:prospect!inner ( \"businessName\", industry, \"keyPoints\" )")
    .order("lastContactedAt", { ascending: false, nullsFirst: false })
    .limit(MAX_ENTRIES);
  if (f.campaignId) q = q.eq("campaignId", f.campaignId);
  if (f.status) q = q.eq("status", f.status);
  if (f.priority) q = f.priority === "-" ? q.is("priority", null) : q.eq("priority", f.priority);
  const w = lastContactWindow({ contact: f.contact, from: f.from, to: f.to });
  if (w.never) q = q.is("lastContactedAt", null);
  if (w.from) q = q.gte("lastContactedAt", w.from);
  if (w.to) q = q.lt("lastContactedAt", w.to);
  const { data: rawEntries, error } = await q;
  if (error) throw new Error(`Could not load prospects: ${error.message}`);

  type Entry = { prospectId: string; status: string; priority: string | null; lostReason: string | null; lostLesson: string | null; lastContactedAt: string | null; campaign: string | null; businessName: string; industry: string | null; keyPoints: Partial<KeyPoints> };
  let entries: Entry[] = (rawEntries ?? []).map((e) => {
    const p = one(e.prospect) as { businessName: string; industry: string | null; keyPoints: Partial<KeyPoints> | null } | null;
    return {
      prospectId: String(e.prospectId), status: String(e.status), priority: e.priority ?? null, lostReason: e.lostReason ?? null, lostLesson: e.lostLesson ?? null,
      lastContactedAt: e.lastContactedAt ?? null, campaign: (one(e.campaign) as { name?: string } | null)?.name ?? null,
      businessName: p?.businessName ?? "", industry: p?.industry ?? null, keyPoints: p?.keyPoints ?? {},
    };
  });

  // Only prospects this user has worked: logged a touch, a note or a status.
  if ((f.scope ?? "mine") === "mine") {
    const { data: mine } = await db.from("prospect_activity").select("\"prospectId\"").eq("actorId", me.id).limit(20000);
    const ids = new Set((mine ?? []).map((m) => String(m.prospectId)));
    entries = entries.filter((e) => ids.has(e.prospectId));
  }
  const industries = [...new Set(entries.map((e) => e.industry).filter((i): i is string => !!i))].sort((a, b) => a.localeCompare(b));
  if (f.industry) entries = entries.filter((e) => e.industry === f.industry);

  // A prospect in several campaigns counts once, by its most recent entry.
  const byProspect = new Map<string, Entry>();
  for (const e of entries) if (!byProspect.has(e.prospectId)) byProspect.set(e.prospectId, e);
  const prospects = [...byProspect.values()];

  // Their conversation notes.
  const notesBy = new Map<string, LearningNote[]>();
  const ids = prospects.map((p) => p.prospectId);
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from("prospect_activity")
      .select("\"prospectId\", type, \"occurredAt\", topics, needs, objections, \"nextStep\", sentiment, content, \"lostReason\", lesson, actor:app_user ( fullName )")
      .in("prospectId", ids.slice(i, i + 200))
      .order("occurredAt", { ascending: false })
      .limit(5000);
    for (const a of data ?? []) {
      const hasNotes = (a.topics?.length ?? 0) > 0 || a.needs || a.objections || a.nextStep || a.sentiment || a.lostReason || a.lesson
        || (a.content && a.type !== "STATUS_CHANGED");
      if (!hasNotes) continue;
      const list = notesBy.get(String(a.prospectId)) ?? [];
      list.push({
        type: a.type, occurredAt: a.occurredAt, actor: (one(a.actor) as { fullName?: string } | null)?.fullName ?? null,
        topics: (a.topics ?? []) as string[], needs: a.needs ?? null, objections: a.objections ?? null, nextStep: a.nextStep ?? null,
        sentiment: a.sentiment ?? null, content: a.content ?? null, lostReason: a.lostReason ?? null, lesson: a.lesson ?? null,
      });
      notesBy.set(String(a.prospectId), list);
    }
  }

  const topicCount = new Map<string, { prospects: number; reachedMeeting: number }>();
  const sentiment = { POSITIVE: 0, NEUTRAL: 0, NEGATIVE: 0 };
  const objections: LearningSummary["objections"] = [];
  for (const p of prospects) {
    const notes = notesBy.get(p.prospectId) ?? [];
    for (const t of new Set(notes.flatMap((n) => n.topics))) {
      const c = topicCount.get(t) ?? { prospects: 0, reachedMeeting: 0 };
      c.prospects++;
      if (PROGRESSED.includes(p.status)) c.reachedMeeting++;
      topicCount.set(t, c);
    }
    for (const n of notes) {
      if (n.sentiment && n.sentiment in sentiment) sentiment[n.sentiment as keyof typeof sentiment]++;
      if (n.objections) objections.push({ text: n.objections, businessName: p.businessName, prospectId: p.prospectId, at: n.occurredAt });
    }
  }
  const lostCount = new Map<string, number>();
  for (const p of prospects) if (p.lostReason) lostCount.set(p.lostReason, (lostCount.get(p.lostReason) ?? 0) + 1);

  return {
    total: prospects.length,
    shown: Math.min(prospects.length, SHOW),
    topics: [...topicCount.entries()].map(([topic, c]) => ({ topic, ...c })).sort((a, b) => b.prospects - a.prospects),
    lostReasons: [...lostCount.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    sentiment,
    objections: objections.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30),
    lessons: prospects.filter((p) => p.lostLesson).slice(0, 30).map((p) => ({ text: p.lostLesson!, reason: p.lostReason, businessName: p.businessName, prospectId: p.prospectId })),
    // Prospects with notes first, so the list shows what can be learned from.
    prospects: prospects
      .map((p) => ({ ...p, notes: (notesBy.get(p.prospectId) ?? []).slice(0, 10) }))
      .sort((a, b) => Number(b.notes.length > 0 || Object.values(b.keyPoints).some(Boolean)) - Number(a.notes.length > 0 || Object.values(a.keyPoints).some(Boolean)))
      .slice(0, SHOW),
    industries,
  };
}
