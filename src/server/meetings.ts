"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Resend } from "@/lib/mail";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase";
import { authorize, can, datePrefsFor, PERMISSIONS, type SessionUser } from "@/lib/authz";
import { icsInvite, googleCalendarUrl } from "@/lib/calendar-links";
import { renderDocumentEmail, brandingFromSettings, emailSettingsFromRow, EMAIL_SETTINGS_ID } from "@/lib/email-template";
import { isReservedAddress } from "@/lib/notification-mailer";
import type { ActionResult } from "./partners";

/**
 * Book a Meeting with a prospect, lead or contact. The meeting is saved, every
 * attendee gets an email with a calendar invitation (.ics, METHOD:REQUEST),
 * and so does the organiser at their own login address, so it lands on their
 * calendar too. Reschedule and cancel re-send with the same UID and a higher
 * SEQUENCE, so calendars update the event instead of adding another.
 */

export type MeetingEntity = "Prospect" | "Lead" | "Contact";

const READ: Record<MeetingEntity, string> = {
  Prospect: PERMISSIONS.PROSPECT_READ,
  Lead: PERMISSIONS.LEAD_READ,
  Contact: PERMISSIONS.ACCOUNT_READ,
};

export interface MeetingPerson { name: string; email: string; kind: "EXTERNAL" | "INTERNAL"; userId?: string | null }

export interface BookingContext {
  entityName: string;
  timeZone: string;
  organizer: { name: string; email: string };
  /** The record's own people, offered and pre-ticked. */
  defaults: MeetingPerson[];
  /** Other people to offer: colleagues, and contacts on the same account. */
  suggestions: MeetingPerson[];
  /** The organiser's own upcoming meetings, to mark busy slots. */
  busy: { start: string; minutes: number }[];
}

export interface MeetingRow {
  id: string;
  title: string;
  agenda: string | null;
  startAt: string;
  durationMinutes: number;
  timeZone: string;
  meetingType: string;
  location: string | null;
  status: string;
  organizer: string | null;
  attendees: { name: string | null; email: string; kind: string; emailStatus: string }[];
}

async function gate(entityType: MeetingEntity): Promise<{ ok: true; user: SessionUser } | { ok: false; error: string }> {
  const auth = await authorize(READ[entityType]);
  if (!auth.ok) return auth;
  if (auth.user.userType !== "INTERNAL" || auth.user.partnerId) return { ok: false, error: "Only staff can book meetings." };
  return auth;
}

/** The record, read with the person's own access, so they can only book what they can see. */
async function loadRecord(entityType: MeetingEntity, id: string): Promise<{ name: string; people: MeetingPerson[]; accountId: string | null } | null> {
  const db = await supabaseServer();
  if (entityType === "Lead") {
    const { data } = await db.from("lead").select("\"firstName\", \"lastName\", email, \"companyName\"").eq("id", id).maybeSingle();
    if (!data) return null;
    const name = `${data.firstName ?? ""} ${data.lastName ?? ""}`.trim() || data.companyName || "Lead";
    return { name, accountId: null, people: data.email ? [{ name, email: data.email, kind: "EXTERNAL" }] : [] };
  }
  if (entityType === "Contact") {
    const { data } = await db.from("contact").select("\"firstName\", \"lastName\", email, \"accountId\"").eq("id", id).maybeSingle();
    if (!data) return null;
    const name = `${data.firstName ?? ""} ${data.lastName ?? ""}`.trim() || "Contact";
    return { name, accountId: data.accountId ?? null, people: data.email ? [{ name, email: data.email, kind: "EXTERNAL" }] : [] };
  }
  const { data } = await db.from("prospect").select("\"businessName\", emails:prospect_email ( email, \"isPrimary\" ), people:prospect_person ( name, email, \"isPrimary\" )").eq("id", id).maybeSingle();
  if (!data) return null;
  const people: MeetingPerson[] = [];
  const persons = (data.people ?? []) as { name: string; email: string | null; isPrimary: boolean }[];
  for (const p of persons.filter((p) => p.email).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))) people.push({ name: p.name, email: p.email!, kind: "EXTERNAL" });
  const emails = (data.emails ?? []) as { email: string; isPrimary: boolean }[];
  for (const e of emails.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))) {
    if (!people.some((p) => p.email.toLowerCase() === e.email.toLowerCase())) people.push({ name: data.businessName, email: e.email, kind: "EXTERNAL" });
  }
  return { name: data.businessName, accountId: null, people };
}

export async function getBookingContext(entityType: MeetingEntity, entityId: string): Promise<ActionResult<BookingContext>> {
  const auth = await gate(entityType);
  if (!auth.ok) return auth;
  const record = await loadRecord(entityType, entityId);
  if (!record) return { ok: false, error: "That record was not found, or you cannot see it." };
  const admin = supabaseAdmin();
  const me = auth.user;
  const [{ data: users }, { data: mine }, contacts] = await Promise.all([
    admin.from("app_user").select("id, \"fullName\", email").eq("status", "ACTIVE").is("deletedAt", null).is("partnerId", null).eq("userType", "INTERNAL").order("fullName"),
    admin.from("meeting").select("\"startAt\", \"durationMinutes\"").eq("organizerId", me.id).eq("status", "SCHEDULED").gte("startAt", new Date(Date.now() - 86_400_000).toISOString()),
    record.accountId
      ? (await supabaseServer()).from("contact").select("\"firstName\", \"lastName\", email").eq("accountId", record.accountId).not("email", "is", null).neq("id", entityId).is("deletedAt", null).limit(50)
      : Promise.resolve({ data: [] as { firstName: string | null; lastName: string | null; email: string | null }[] }),
  ]);
  const suggestions: MeetingPerson[] = [
    ...(contacts.data ?? []).map((c) => ({ name: `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || c.email!, email: c.email!, kind: "EXTERNAL" as const })),
    ...(users ?? []).filter((u) => u.id !== me.id && u.email).map((u) => ({ name: u.fullName, email: u.email, kind: "INTERNAL" as const, userId: u.id })),
  ];
  return {
    ok: true,
    data: {
      entityName: record.name,
      timeZone: datePrefsFor(me).timeZone ?? "Asia/Karachi",
      organizer: { name: me.fullName, email: me.email },
      defaults: record.people,
      suggestions,
      busy: (mine ?? []).map((m) => ({ start: m.startAt, minutes: m.durationMinutes })),
    },
  };
}

const bookSchema = z.object({
  entityType: z.enum(["Prospect", "Lead", "Contact"]),
  entityId: z.string().uuid(),
  title: z.string().trim().min(1, "Give the meeting a title.").max(255),
  agenda: z.string().max(5000).optional().default(""),
  startAt: z.string().datetime({ message: "Pick a date and time." }),
  durationMinutes: z.number().int().min(5).max(600),
  timeZone: z.string().min(1).max(64),
  meetingType: z.enum(["ONLINE", "PHONE", "IN_PERSON"]),
  location: z.string().trim().max(500).optional().default(""),
  attendees: z.array(z.object({
    name: z.string().max(255).optional().nullable(),
    email: z.string().trim().email("One of the attendee emails is not valid."),
    kind: z.enum(["EXTERNAL", "INTERNAL"]),
    userId: z.string().uuid().optional().nullable(),
  })).min(1, "Add at least one attendee.").max(50),
});

export async function bookMeeting(input: z.input<typeof bookSchema>): Promise<ActionResult<{ id: string; sent: number; failed: string[] }>> {
  const parsed = bookSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the meeting." };
  const d = parsed.data;
  const auth = await gate(d.entityType);
  if (!auth.ok) return auth;
  const me = auth.user;
  const record = await loadRecord(d.entityType, d.entityId);
  if (!record) return { ok: false, error: "That record was not found, or you cannot see it." };
  if (new Date(d.startAt).getTime() < Date.now() - 5 * 60_000) return { ok: false, error: "That time has already passed." };

  // One row per address; the organiser is added separately.
  const seen = new Set([me.email.toLowerCase()]);
  const attendees = d.attendees.filter((a) => { const k = a.email.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  if (!attendees.length) return { ok: false, error: "Add at least one attendee besides yourself." };

  const db = supabaseAdmin();
  const id = randomUUID();
  const now = new Date().toISOString();
  const end = new Date(new Date(d.startAt).getTime() + d.durationMinutes * 60_000).toISOString();

  // Lead and contact meetings also go on the activity timeline and My Work.
  let activityId: string | null = null;
  if (d.entityType !== "Prospect") {
    activityId = randomUUID();
    const { error } = await db.from("activity").insert({
      id: activityId, activityType: "MEETING", subject: d.title, description: d.agenda || null, ownerUserId: me.id,
      contactId: d.entityType === "Contact" ? d.entityId : null, relatedEntityType: d.entityType, relatedEntityId: d.entityId,
      startAt: d.startAt, dueAt: end, location: d.location || null, status: "OPEN", updatedAt: now,
    });
    if (error) activityId = null;
  }

  const { error } = await db.from("meeting").insert({
    id, entityType: d.entityType, entityId: d.entityId, entityName: record.name, title: d.title, agenda: d.agenda || null,
    startAt: d.startAt, durationMinutes: d.durationMinutes, timeZone: d.timeZone, meetingType: d.meetingType,
    location: d.location || null, organizerId: me.id, activityId, updatedAt: now,
  });
  if (error) return { ok: false, error: `Could not save the meeting: ${error.message}` };
  await db.from("meeting_attendee").insert([
    { meetingId: id, name: me.fullName, email: me.email, kind: "ORGANIZER", userId: me.id },
    ...attendees.map((a) => ({ meetingId: id, name: a.name || null, email: a.email, kind: a.kind, userId: a.userId ?? null })),
  ]);

  const result = await sendInvites(id, "REQUEST");
  return { ok: true, data: { id, ...result } };
}

const rescheduleSchema = z.object({
  id: z.string().uuid(),
  startAt: z.string().datetime({ message: "Pick a date and time." }),
  durationMinutes: z.number().int().min(5).max(600),
});

export async function rescheduleMeeting(input: z.input<typeof rescheduleSchema>): Promise<ActionResult<{ sent: number; failed: string[] }>> {
  const parsed = rescheduleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the time." };
  const m = await ownMeeting(parsed.data.id);
  if (!m.ok) return m;
  if (new Date(parsed.data.startAt).getTime() < Date.now() - 5 * 60_000) return { ok: false, error: "That time has already passed." };
  const db = supabaseAdmin();
  const now = new Date().toISOString();
  await db.from("meeting").update({ startAt: parsed.data.startAt, durationMinutes: parsed.data.durationMinutes, sequence: m.data.sequence + 1, updatedAt: now }).eq("id", m.data.id);
  if (m.data.activityId) {
    const end = new Date(new Date(parsed.data.startAt).getTime() + parsed.data.durationMinutes * 60_000).toISOString();
    await db.from("activity").update({ startAt: parsed.data.startAt, dueAt: end, updatedAt: now }).eq("id", m.data.activityId);
  }
  return { ok: true, data: await sendInvites(m.data.id, "REQUEST") };
}

export async function cancelMeeting(id: string): Promise<ActionResult<{ sent: number; failed: string[] }>> {
  const m = await ownMeeting(id);
  if (!m.ok) return m;
  const db = supabaseAdmin();
  const now = new Date().toISOString();
  await db.from("meeting").update({ status: "CANCELLED", sequence: m.data.sequence + 1, updatedAt: now }).eq("id", m.data.id);
  if (m.data.activityId) await db.from("activity").update({ status: "CANCELLED", updatedAt: now }).eq("id", m.data.activityId);
  return { ok: true, data: await sendInvites(m.data.id, "CANCEL") };
}

/** Only the organiser, or a CRM/Super Admin, may change a meeting. */
async function ownMeeting(id: string): Promise<ActionResult<{ id: string; sequence: number; activityId: string | null }>> {
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Meeting not found." };
  const { data } = await supabaseAdmin().from("meeting").select("id, sequence, \"activityId\", \"organizerId\", \"entityType\", status").eq("id", id).maybeSingle();
  if (!data) return { ok: false, error: "Meeting not found." };
  const auth = await gate(data.entityType as MeetingEntity);
  if (!auth.ok) return auth;
  const admin = auth.user.permissions.includes("*") || auth.user.permissions.includes("all:except-delete");
  if (data.organizerId !== auth.user.id && !admin) return { ok: false, error: "Only the person who booked this meeting can change it." };
  if (data.status !== "SCHEDULED") return { ok: false, error: "This meeting is no longer scheduled." };
  return { ok: true, data: { id: data.id, sequence: data.sequence, activityId: data.activityId } };
}

export async function listMeetingsFor(entityType: MeetingEntity, entityId: string): Promise<{ meetings: MeetingRow[]; canBook: boolean; meId: string | null }> {
  const auth = await gate(entityType);
  if (!auth.ok) return { meetings: [], canBook: false, meId: null };
  const db = await supabaseServer();
  const { data } = await db.from("meeting")
    .select("id, title, agenda, \"startAt\", \"durationMinutes\", \"timeZone\", \"meetingType\", location, status, organizer:app_user!meeting_organizerId_fkey ( \"fullName\" ), attendees:meeting_attendee ( name, email, kind, \"emailStatus\" )")
    .eq("entityType", entityType).eq("entityId", entityId).order("startAt", { ascending: false }).limit(50);
  const meetings = (data ?? []).map((m) => {
    const org = (Array.isArray(m.organizer) ? m.organizer[0] : m.organizer) as { fullName?: string } | null;
    return { ...m, organizer: org?.fullName ?? null } as unknown as MeetingRow;
  });
  return { meetings, canBook: can(auth.user, READ[entityType]), meId: auth.user.id };
}

// ---------------------------------------------------------------------------
// The dashboard: find who to meet, and my upcoming meetings
// ---------------------------------------------------------------------------

export interface MeetingTarget { entityType: MeetingEntity; id: string; name: string; detail: string | null }

/** Prospects, leads and contacts matching the text, among those the person may see. */
export async function searchMeetingTargets(text: string): Promise<MeetingTarget[]> {
  const auth = await authorize();
  if (!auth.ok || auth.user.userType !== "INTERNAL" || auth.user.partnerId) return [];
  const q = text.trim().replace(/[%_,()*\\]/g, " ").trim();
  if (q.length < 2) return [];
  const like = `%${q}%`;
  const db = await supabaseServer();
  const me = auth.user;
  const [prospects, leads, contacts] = await Promise.all([
    can(me, READ.Prospect)
      ? db.from("prospect").select("id, \"businessName\", industry").ilike("businessName", like).limit(8)
      : Promise.resolve({ data: [] as { id: string; businessName: string; industry: string | null }[] }),
    can(me, READ.Lead)
      ? db.from("lead").select("id, \"firstName\", \"lastName\", \"companyName\", email").is("deletedAt", null)
          .or(`firstName.ilike.${like},lastName.ilike.${like},companyName.ilike.${like},email.ilike.${like}`).limit(8)
      : Promise.resolve({ data: [] as { id: string; firstName: string | null; lastName: string | null; companyName: string | null; email: string | null }[] }),
    can(me, READ.Contact)
      ? db.from("contact").select("id, \"firstName\", \"lastName\", email, account:account ( name )").is("deletedAt", null)
          .or(`firstName.ilike.${like},lastName.ilike.${like},email.ilike.${like}`).limit(8)
      : Promise.resolve({ data: [] as { id: string; firstName: string | null; lastName: string | null; email: string | null; account: unknown }[] }),
  ]);
  const name = (f: string | null, l: string | null) => `${f ?? ""} ${l ?? ""}`.trim();
  return [
    ...(prospects.data ?? []).map((p) => ({ entityType: "Prospect" as const, id: p.id, name: p.businessName, detail: p.industry ?? null })),
    ...(leads.data ?? []).map((l) => ({ entityType: "Lead" as const, id: l.id, name: name(l.firstName, l.lastName) || l.companyName || "Lead", detail: [l.companyName, l.email].filter(Boolean).join(" · ") || null })),
    ...(contacts.data ?? []).map((c) => {
      const acc = (Array.isArray(c.account) ? c.account[0] : c.account) as { name?: string } | null;
      return { entityType: "Contact" as const, id: c.id, name: name(c.firstName, c.lastName) || c.email || "Contact", detail: [acc?.name, c.email].filter(Boolean).join(" · ") || null };
    }),
  ];
}

export interface UpcomingMeeting { id: string; title: string; startAt: string; durationMinutes: number; meetingType: string; location: string | null; entityType: MeetingEntity; entityId: string; entityName: string | null }

/** My next meetings: ones I organise or was invited to as a colleague. */
export async function listMyUpcomingMeetings(limit = 5): Promise<UpcomingMeeting[]> {
  const auth = await authorize();
  if (!auth.ok || auth.user.userType !== "INTERNAL" || auth.user.partnerId) return [];
  const db = supabaseAdmin();
  const { data: invited } = await db.from("meeting_attendee").select("\"meetingId\"").eq("userId", auth.user.id).limit(500);
  const ids = Array.from(new Set((invited ?? []).map((r) => r.meetingId)));
  // Still showing a meeting that started up to its own length ago (in progress).
  const since = new Date(Date.now() - 3 * 3_600_000).toISOString();
  let query = db.from("meeting")
    .select("id, title, \"startAt\", \"durationMinutes\", \"meetingType\", location, \"entityType\", \"entityId\", \"entityName\"")
    .eq("status", "SCHEDULED").gte("startAt", since).order("startAt").limit(limit + 10);
  query = ids.length ? query.or(`organizerId.eq.${auth.user.id},id.in.(${ids.join(",")})`) : query.eq("organizerId", auth.user.id);
  const { data } = await query;
  const now = Date.now();
  return ((data ?? []) as UpcomingMeeting[])
    .filter((m) => new Date(m.startAt).getTime() + m.durationMinutes * 60_000 > now)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const TYPE_LABEL: Record<string, string> = { ONLINE: "Online", PHONE: "Phone call", IN_PERSON: "In person" };

function when(startAt: string, minutes: number, timeZone: string) {
  const start = new Date(startAt);
  const endD = new Date(start.getTime() + minutes * 60_000);
  const date = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone }).format(start);
  const t = (d: Date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(d);
  const zone = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" }).formatToParts(start).find((p) => p.type === "timeZoneName")?.value ?? timeZone;
  return { date, time: `${t(start)} to ${t(endD)} (${zone})` };
}

async function sendInvites(meetingId: string, method: "REQUEST" | "CANCEL"): Promise<{ sent: number; failed: string[] }> {
  const db = supabaseAdmin();
  const { data: m } = await db.from("meeting").select("*, attendees:meeting_attendee ( id, name, email, kind )").eq("id", meetingId).single();
  const attendees = (m.attendees ?? []) as { id: string; name: string | null; email: string; kind: string }[];
  const organizer = attendees.find((a) => a.kind === "ORGANIZER") ?? { name: "BabulTech CRM", email: "" };
  const guests = attendees.filter((a) => a.kind !== "ORGANIZER");

  const { data: settings } = await db.from("email_settings").select("*").eq("id", EMAIL_SETTINGS_ID).maybeSingle();
  const branding = brandingFromSettings(emailSettingsFromRow(settings));
  const location = m.location || (m.meetingType === "PHONE" ? "Phone call" : "");
  const details = [m.agenda ? `Agenda:\n${m.agenda}` : "", `Organiser: ${organizer.name} (${organizer.email})`].filter(Boolean).join("\n\n");
  const event = { title: m.title, start: new Date(m.startAt), minutes: m.durationMinutes, details, location: location || undefined };
  const ics = icsInvite({ ...event, organizer: { name: organizer.name ?? "", email: organizer.email }, attendees: attendees.map((a) => ({ name: a.name, email: a.email })), sequence: m.sequence, method }, m.id);
  const cancelled = method === "CANCEL";
  const rescheduled = !cancelled && m.sequence > 0;

  const { date, time } = when(m.startAt, m.durationMinutes, m.timeZone);
  const link = /^https?:\/\//.test(m.location ?? "") ? m.location : null;
  const p = "margin:0 0 10px;font-size:15px;line-height:1.6;color:#101828;";
  const row = (label: string, value: string) =>
    `<tr><td style="padding:8px 12px 8px 0;font-size:13px;color:#475467;vertical-align:top;white-space:nowrap;">${label}</td><td style="padding:8px 0;font-size:14px;color:#101828;vertical-align:top;">${value}</td></tr>`;
  const intro = cancelled
    ? `<strong>${esc(organizer.name ?? "")}</strong> has cancelled this meeting. It will be removed from your calendar.`
    : rescheduled
      ? `<strong>${esc(organizer.name ?? "")}</strong> has moved this meeting to a new time. Your calendar will update.`
      : `<strong>${esc(organizer.name ?? "")}</strong> has invited you to a meeting. Open the attached invitation, or use the buttons in your email app, to add it to your calendar.`;
  const bodyHtml =
    `<p style="${p}">${intro}</p>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:8px 0 12px;border-top:1px solid #EAECF0;border-bottom:1px solid #EAECF0;">` +
    row("Meeting", `<strong>${esc(m.title)}</strong>${cancelled ? ` <span style="color:#B42318;font-weight:600;">(cancelled)</span>` : ""}`) +
    row("Date", esc(date)) +
    row("Time", esc(time)) +
    row("Where", esc(TYPE_LABEL[m.meetingType] ?? m.meetingType) + (link ? `: <a href="${esc(link)}" style="color:#0B7A5B;">${esc(link)}</a>` : m.location ? `: ${esc(m.location)}` : "")) +
    row("Attendees", attendees.map((a) => esc(a.name || a.email)).join(", ")) +
    (m.agenda ? row("Agenda", esc(m.agenda).replace(/\n/g, "<br>")) : "") +
    `</table>`;
  const plain = [
    cancelled ? "This meeting has been cancelled." : rescheduled ? "This meeting has moved to a new time." : `${organizer.name} has invited you to a meeting.`,
    `Meeting: ${m.title}`, `Date: ${date}`, `Time: ${time}`,
    `Where: ${TYPE_LABEL[m.meetingType] ?? m.meetingType}${m.location ? `: ${m.location}` : ""}`,
    `Attendees: ${attendees.map((a) => a.name || a.email).join(", ")}`,
    m.agenda ? `Agenda:\n${m.agenda}` : "",
  ].filter(Boolean).join("\n");

  const { html, text } = renderDocumentEmail({
    branding,
    documentTitle: cancelled ? "Meeting cancelled" : rescheduled ? "Meeting rescheduled" : "Meeting invitation",
    message: plain,
    trustedHtml: bodyHtml,
    summary: [],
    action: cancelled ? undefined : link ? { label: "Join meeting", url: link } : { label: "Add to Google Calendar", url: googleCalendarUrl(event) },
    senderName: organizer.name ?? branding.companyName,
  });
  const subject = `${cancelled ? "Cancelled" : rescheduled ? "Updated" : "Invitation"}: ${m.title}, ${date}`;

  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM ?? "BabulTech CRM <onboarding@resend.dev>";
  const out = { sent: 0, failed: [] as string[] };
  // Guests first, then the organiser's own copy at their login address.
  for (const a of [...guests, ...attendees.filter((x) => x.kind === "ORGANIZER")]) {
    if (!a.email || isReservedAddress(a.email)) continue;
    if (!key) { out.failed.push(a.email); continue; }
    const res = await new Resend(key, "Meeting invitation").emails.send({
      from, to: [a.email], subject, html, text,
      replyTo: organizer.email || undefined,
      attachments: [{ filename: cancelled ? "cancel.ics" : "invite.ics", content: Buffer.from(ics).toString("base64"), contentType: `text/calendar; method=${method}; charset=UTF-8` }],
    }, { entityType: m.entityType, entityId: m.entityId });
    await db.from("meeting_attendee").update({ emailStatus: res.error ? "FAILED" : "SENT" }).eq("id", a.id);
    if (res.error) out.failed.push(a.email); else out.sent++;
  }
  return out;
}
