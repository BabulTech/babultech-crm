"use server";

import { z } from "zod";
import { Resend } from "@/lib/mail";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase";
import { authorize, datePrefsFor, PERMISSIONS, type SessionUser } from "@/lib/authz";
import { describeInvalid } from "@/lib/form-errors";
import { icsInvite } from "@/lib/calendar-links";
import { renderDocumentEmail, brandingFromSettings, emailSettingsFromRow, EMAIL_SETTINGS_ID } from "@/lib/email-template";
import { isReservedAddress } from "@/lib/notification-mailer";
import { ALL_DAY_REMIND_MINUTES, dayKeyIn, minutesIn, offsetLabel, zonedInstant } from "@/lib/zoned-time";
import { TASK_TYPE_LABELS } from "@/lib/prospect-outreach";
import type { ActionResult } from "./partners";

/**
 * Outreach tasks with a date and time, reminders, and a calendar entry.
 * The task row is written with the person's own access (so campaign rules
 * apply); its reminders are written by the server once that succeeded. The
 * reminders are sent by prospect_task_reminders_tick() every five minutes.
 */

export type ReminderChannel = "BELL" | "EMAIL" | "BOTH";
export interface TaskReminderInput { offsetMinutes: number; channel: ReminderChannel }

export interface OutreachTaskForm {
  timeZone: string;
  meId: string;
  assignees: { id: string; name: string }[];
  /** Days with open tasks for me, "2026-11-30" → count, to dot the calendar. */
  busyDays: Record<string, number>;
  task: null | {
    id: string; title: string; type: string; priority: string; notes: string | null; assignedTo: string | null;
    prospectId: string | null; prospectName: string | null; campaignId: string | null;
    date: string; minutes: number | null; onCalendar: boolean; reminders: TaskReminderInput[];
  };
}

async function gate(): Promise<{ ok: true; user: SessionUser } | { ok: false; error: string }> {
  return authorize(PERMISSIONS.PROSPECT_WRITE);
}

const zoneOf = (u: SessionUser) => datePrefsFor(u).timeZone ?? "Asia/Karachi";

export async function getOutreachTaskForm(taskId?: string | null): Promise<ActionResult<OutreachTaskForm>> {
  const auth = await gate();
  if (!auth.ok) return auth;
  const me = auth.user;
  const tz = zoneOf(me);
  const admin = supabaseAdmin();
  const db = await supabaseServer();
  const today = dayKeyIn(new Date(), tz);
  const until = new Date(Date.now() + 120 * 86_400_000).toISOString().slice(0, 10);

  const [people, busy] = await Promise.all([
    me.partnerId
      ? admin.from("app_user").select("id, \"fullName\"").eq("status", "ACTIVE").is("deletedAt", null).eq("partnerId", me.partnerId).order("fullName")
      : db.from("app_user").select("id, \"fullName\"").eq("status", "ACTIVE").is("deletedAt", null).is("partnerId", null).order("fullName"),
    db.from("prospect_task").select("\"dueDate\"").eq("assignedTo", me.id).eq("status", "open").gte("dueDate", today).lte("dueDate", until).limit(1000),
  ]);
  const busyDays: Record<string, number> = {};
  for (const r of busy.data ?? []) busyDays[r.dueDate] = (busyDays[r.dueDate] ?? 0) + 1;

  let task: OutreachTaskForm["task"] = null;
  if (taskId) {
    const { data: t } = await db.from("prospect_task")
      .select("id, title, type, priority, notes, \"assignedTo\", \"prospectId\", \"campaignId\", \"dueDate\", \"dueAt\", \"onCalendar\", prospect:prospect ( \"businessName\" ), reminders:prospect_task_reminder ( \"offsetMinutes\", channel, \"sentAt\" )")
      .eq("id", taskId).maybeSingle();
    if (!t) return { ok: false, error: "That task was not found, or you cannot see it." };
    const p = (Array.isArray(t.prospect) ? t.prospect[0] : t.prospect) as { businessName?: string } | null;
    const due = t.dueAt ? new Date(t.dueAt) : null;
    task = {
      id: t.id, title: t.title, type: t.type, priority: t.priority, notes: t.notes ?? null, assignedTo: t.assignedTo,
      prospectId: t.prospectId, prospectName: p?.businessName ?? null, campaignId: t.campaignId,
      date: due ? dayKeyIn(due, tz) : t.dueDate, minutes: due ? minutesIn(due, tz) : null, onCalendar: Boolean(t.onCalendar),
      reminders: ((t.reminders ?? []) as { offsetMinutes: number; channel: ReminderChannel; sentAt: string | null }[])
        .sort((a, b) => a.offsetMinutes - b.offsetMinutes).map((r) => ({ offsetMinutes: r.offsetMinutes, channel: r.channel })),
    };
  }
  return {
    ok: true,
    data: { timeZone: tz, meId: me.id, assignees: (people.data ?? []).map((u) => ({ id: u.id, name: u.fullName })), busyDays, task },
  };
}

/** Prospects to attach a task to, from the Outreach Tasks page. */
export async function searchTaskProspects(text: string): Promise<{ id: string; name: string; detail: string | null }[]> {
  const auth = await gate();
  if (!auth.ok) return [];
  const q = text.trim().replace(/[%_,()*\\]/g, " ").trim();
  if (q.length < 2) return [];
  const db = await supabaseServer();
  const { data } = await db.from("prospect").select("id, \"businessName\", industry, city").ilike("businessName", `%${q}%`).order("businessName").limit(10);
  return (data ?? []).map((p) => ({ id: p.id, name: p.businessName, detail: [p.industry, p.city].filter(Boolean).join(" · ") || null }));
}

const saveSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(1, "Say what the task is.").max(300),
  type: z.enum(["followup_email", "call_lead", "meeting_reminder", "general_reminder"]),
  priority: z.enum(["low", "medium", "high"]),
  notes: z.string().max(5000).optional().default(""),
  prospectId: z.string().uuid().optional().nullable(),
  campaignId: z.string().uuid().optional().nullable(),
  assignedTo: z.string().uuid().optional().nullable(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date."),
  /** Minutes after midnight in timeZone; null for an all-day task. */
  minutes: z.number().int().min(0).max(1439).nullable(),
  timeZone: z.string().min(1).max(64),
  onCalendar: z.boolean(),
  reminders: z.array(z.object({ offsetMinutes: z.number().int().min(0).max(43200), channel: z.enum(["BELL", "EMAIL", "BOTH"]) })).max(10),
});

export async function saveOutreachTask(input: z.input<typeof saveSchema>): Promise<ActionResult<{ id: string; calendar: "sent" | "failed" | null; skipped: number }>> {
  const auth = await gate();
  if (!auth.ok) return auth;
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: describeInvalid(parsed.error) };
  const d = parsed.data;
  const me = auth.user;
  const dueAt = d.minutes === null ? null : zonedInstant(d.date, d.minutes, d.timeZone);
  const db = await supabaseServer();
  const admin = supabaseAdmin();

  const row = {
    title: d.title, type: d.type, priority: d.priority, notes: d.notes || null,
    prospectId: d.prospectId ?? null, campaignId: d.campaignId ?? null,
    assignedTo: d.assignedTo ?? me.id, dueDate: d.date, dueAt: dueAt?.toISOString() ?? null, onCalendar: d.onCalendar,
  };

  let id = d.id ?? null;
  let before: { onCalendar: boolean; calendarSequence: number; assignedTo: string | null } | null = null;
  if (id) {
    const { data: old } = await db.from("prospect_task").select("\"onCalendar\", \"calendarSequence\", \"assignedTo\", status").eq("id", id).maybeSingle();
    if (!old) return { ok: false, error: "That task was not found, or you cannot change it." };
    before = old;
    const { error } = await db.from("prospect_task").update({ ...row, calendarSequence: old.calendarSequence + 1 }).eq("id", id);
    if (error) return { ok: false, error: /row-level security/i.test(error.message) ? "You cannot change tasks in that campaign." : error.message };
  } else {
    const { data, error } = await db.from("prospect_task").insert({ ...row, createdById: me.id }).select("id").single();
    if (error || !data) return { ok: false, error: error && /row-level security/i.test(error.message) ? "You cannot add tasks to that campaign." : error?.message ?? "Could not save the task." };
    id = data.id as string;
  }

  // Reminders: replace the ones not yet sent.
  await admin.from("prospect_task_reminder").delete().eq("taskId", id).is("sentAt", null);
  const base = dueAt ?? zonedInstant(d.date, ALL_DAY_REMIND_MINUTES, d.timeZone);
  const prospectName = d.prospectId ? (await db.from("prospect").select("\"businessName\"").eq("id", d.prospectId).maybeSingle()).data?.businessName ?? null : null;
  const dueText = dueAt
    ? new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: d.timeZone }).format(dueAt)
    : `${new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d.date}T00:00:00Z`))} (all day)`;
  const link = d.prospectId ? `/prospects/${d.prospectId}${d.campaignId ? `?campaign=${d.campaignId}` : ""}` : "/prospects/tasks";
  const seen = new Set<number>();
  let skipped = 0;
  const rows = d.reminders.filter((r) => !seen.has(r.offsetMinutes) && seen.add(r.offsetMinutes)).flatMap((r) => {
    const at = new Date(base.getTime() - r.offsetMinutes * 60_000);
    if (at.getTime() < Date.now() - 60_000) { skipped++; return []; }
    const lead = r.offsetMinutes === 0 ? (dueAt ? "Due now" : "Due today") : `In ${offsetLabel(r.offsetMinutes)}`;
    return [{
      taskId: id, offsetMinutes: r.offsetMinutes, remindAt: at.toISOString(), channel: r.channel,
      title: `${lead}: ${d.title}`.slice(0, 300),
      body: [`${TASK_TYPE_LABELS[d.type] ?? "Task"} due ${dueText}`, prospectName ? `Prospect: ${prospectName}` : null, d.notes || null].filter(Boolean).join("\n"),
      link,
    }];
  });
  if (rows.length) {
    const { error } = await admin.from("prospect_task_reminder").insert(rows);
    if (error) return { ok: false, error: `The task was saved, but its reminders were not: ${error.message}` };
  }

  // The calendar: send it (again) when on; take it off when it was on and is no longer,
  // or when it moved to someone else.
  let calendar: "sent" | "failed" | null = null;
  const seq = before ? before.calendarSequence + 1 : 0;
  if (before?.onCalendar && (!d.onCalendar || before.assignedTo !== row.assignedTo) && before.assignedTo) {
    await sendTaskCalendar(id, "CANCEL", seq, before.assignedTo);
  }
  if (d.onCalendar && row.assignedTo) calendar = (await sendTaskCalendar(id, "REQUEST", seq, row.assignedTo)) ? "sent" : "failed";
  return { ok: true, data: { id, calendar, skipped } };
}

/**
 * After a task is ticked done or reopened: take it off the calendar, or put it
 * back. Called by setProspectTaskDone. Reminders need nothing: the check skips
 * those of a task that is no longer open.
 */
export async function syncTaskCalendarAfterStatus(taskId: string, done: boolean): Promise<void> {
  if (!(await gate()).ok || !z.string().uuid().safeParse(taskId).success) return;
  // Only a task the person can see, and only to match its real status.
  const { data: visible } = await (await supabaseServer()).from("prospect_task").select("status").eq("id", taskId).maybeSingle();
  if (!visible || (visible.status === "done") !== done) return;
  const admin = supabaseAdmin();
  const { data: t } = await admin.from("prospect_task").select("\"onCalendar\", \"calendarSequence\", \"assignedTo\", \"dueDate\", \"dueAt\"").eq("id", taskId).maybeSingle();
  if (!t?.onCalendar || !t.assignedTo) return;
  const seq = t.calendarSequence + 1;
  await admin.from("prospect_task").update({ calendarSequence: seq }).eq("id", taskId);
  if (done) await sendTaskCalendar(taskId, "CANCEL", seq, t.assignedTo);
  else if ((t.dueAt ? new Date(t.dueAt).getTime() : Date.parse(`${t.dueDate}T23:59:59Z`)) > Date.now()) await sendTaskCalendar(taskId, "REQUEST", seq, t.assignedTo);
}

async function sendTaskCalendar(taskId: string, method: "REQUEST" | "CANCEL", sequence: number, userId: string): Promise<boolean> {
  const admin = supabaseAdmin();
  const [{ data: t }, { data: u }] = await Promise.all([
    admin.from("prospect_task").select("id, title, type, notes, \"dueDate\", \"dueAt\", \"prospectId\", prospect:prospect ( \"businessName\" )").eq("id", taskId).maybeSingle(),
    admin.from("app_user").select("\"fullName\", email, \"notificationEmail\"").eq("id", userId).maybeSingle(),
  ]);
  if (!t || !u) return false;
  const to = String(u.notificationEmail || u.email || "");
  const key = process.env.RESEND_API_KEY;
  if (!to || isReservedAddress(to) || !key) return false;

  const from = process.env.EMAIL_FROM ?? "BabulTech CRM <onboarding@resend.dev>";
  const fromAddr = /<([^>]+)>/.exec(from)?.[1] ?? from;
  const { data: settings } = await admin.from("email_settings").select("*").eq("id", EMAIL_SETTINGS_ID).maybeSingle();
  const branding = brandingFromSettings(emailSettingsFromRow(settings));
  const { data: company } = await admin.from("company_setting").select("\"publicAppUrl\"").maybeSingle();
  const base = String(company?.publicAppUrl || process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
  const p = (Array.isArray(t.prospect) ? t.prospect[0] : t.prospect) as { businessName?: string } | null;
  const url = base ? `${base}${t.prospectId ? `/prospects/${t.prospectId}` : "/prospects/tasks"}` : null;
  const kind = TASK_TYPE_LABELS[t.type] ?? "Task";
  const title = `${kind}: ${t.title}${p?.businessName ? ` (${p.businessName})` : ""}`;
  const details = [t.notes, url ? `Open in the CRM: ${url}` : null].filter(Boolean).join("\n\n");

  const ics = icsInvite({
    title, start: t.dueAt ? new Date(t.dueAt) : new Date(`${t.dueDate}T00:00:00Z`), minutes: 15, details,
    allDayDate: t.dueAt ? null : t.dueDate,
    organizer: { name: `${branding.companyName} CRM`, email: fromAddr },
    attendees: [{ name: u.fullName, email: to }], sequence, method,
  }, `task-${t.id}`);

  const cancelled = method === "CANCEL";
  const when = t.dueAt
    ? new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Karachi" }).format(new Date(t.dueAt))
    : `${new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${t.dueDate}T00:00:00Z`))}, all day`;
  const message = cancelled
    ? `"${title}" is done or no longer on your calendar, so it has been removed.`
    : `"${title}" is due ${when}. Open the attached invitation to add it to your calendar.`;
  const { html, text } = renderDocumentEmail({
    branding, documentTitle: cancelled ? "Task removed from calendar" : "Task on your calendar",
    message, summary: cancelled ? [] : [{ label: "Due", value: when }, { label: "Kind", value: kind }],
    action: url && !cancelled ? { label: "Open task", url } : undefined, senderName: `${branding.companyName} CRM`,
  });
  const res = await new Resend(key, "Task calendar").emails.send({
    from, to: [to], subject: `${cancelled ? "Removed" : "Task"}: ${t.title}`, html, text,
    attachments: [{ filename: cancelled ? "cancel.ics" : "task.ics", content: Buffer.from(ics).toString("base64"), contentType: `text/calendar; method=${method}; charset=UTF-8` }],
  }, { entityType: "Prospect", entityId: t.prospectId ?? null });
  return !res.error;
}
