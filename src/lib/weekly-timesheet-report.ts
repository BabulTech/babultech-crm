import { randomUUID } from "node:crypto";
import { Resend } from "@/lib/mail";
import { supabaseAdmin } from "./supabase";
import { isReservedAddress } from "./notification-mailer";
import { renderDocumentEmail, brandingFromSettings, emailSettingsFromRow, EMAIL_SETTINGS_ID } from "./email-template";
import { lastWeek } from "./weekly-summary";

/**
 * The Tuesday timesheet report, with the status at the moment it is sent: last week's committed and logged hours, status
 * and approver's notes for everyone who keeps a timesheet (every active
 * employee except Super Admins), emailed to every active internal user and
 * CRM Admin, but not to Super Admins. Partners and customer-portal users never
 * receive it. Queued by pg_cron (timesheet_weekly_report_tick) as a
 * 'weekly_timesheet_report' job.
 */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const hrs = (n: number) => (Math.round(n * 10) / 10).toLocaleString("en-US");
const day = (d: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

const STATUS: Record<string, string> = { APPROVED: "Approved", RETURNED: "Returned", SUBMITTED: "Waiting for approval" };

// Status pill colours: green approved, amber waiting, red missing or returned.
const PILL: Record<string, [string, string]> = {
  Approved: ["#ECFDF3", "#067647"],
  "Waiting for approval": ["#FFFAEB", "#B54708"],
  Returned: ["#FEF3F2", "#B42318"],
  "Not submitted": ["#FEF3F2", "#B42318"],
};
const pill = (status: string) => {
  const [bg, fg] = PILL[status] ?? ["#F2F4F7", "#344054"];
  return `<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:${bg};color:${fg};font-size:12px;font-weight:600;white-space:nowrap;">${esc(status)}</span>`;
};

export async function buildTimesheetReport() {
  const db = supabaseAdmin();
  const { from, to } = lastWeek();
  const nextMonday = new Date(new Date(`${to}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);

  const [{ data: people, error }, { data: sheets }, { data: logs }, { data: users }] = await Promise.all([
    db.rpc("timesheet_people"),
    db.from("weekly_timesheet").select("\"userId\", status, \"committedHours\", \"loggedHours\", remarks").eq("weekStart", from),
    db.from("time_log").select("\"userId\", hours").gte("workDate", from).lt("workDate", nextMonday),
    db.from("app_user").select("id, \"fullName\", email, \"notificationEmail\", \"userType\", role:security_role ( permissions )")
      .eq("status", "ACTIVE").is("deletedAt", null).is("partnerId", null),
  ]);
  if (error) throw new Error(`Could not list timesheet people: ${error.message}`);

  const sheetBy = new Map((sheets ?? []).map((s) => [String(s.userId), s]));
  const loggedBy = new Map<string, number>();
  for (const l of logs ?? []) loggedBy.set(String(l.userId), (loggedBy.get(String(l.userId)) ?? 0) + Number(l.hours));

  const rows = ((people ?? []) as { userId: string; fullName: string; committed: number }[])
    .map((p) => {
      const s = sheetBy.get(p.userId);
      const committed = Number(s?.committedHours ?? p.committed);
      const logged = s ? Number(s.loggedHours) : loggedBy.get(p.userId) ?? 0;
      const status = s ? STATUS[s.status] ?? s.status : "Not submitted";
      return { name: p.fullName, committed, logged, short: logged < committed, status, remarks: String(s?.remarks ?? "").trim() };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const totalC = rows.reduce((t, r) => t + r.committed, 0);
  const totalL = rows.reduce((t, r) => t + r.logged, 0);
  const submitted = rows.filter((r) => r.status !== "Not submitted").length;
  const short = rows.filter((r) => r.short).length;

  const th = "padding:10px 8px;background:#F2F4F7;border-bottom:1px solid #D0D5DD;text-align:left;font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#475467;";
  const td = "padding:10px 8px;border-bottom:1px solid #EAECF0;font-size:14px;color:#101828;vertical-align:middle;";
  const foot = `${td}background:#F9FAFB;font-weight:700;border-bottom:0;`;
  const table =
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;margin:16px 0 8px;border:1px solid #EAECF0;">` +
    `<tr><th style="${th}">Name</th><th style="${th}text-align:right;">Committed</th><th style="${th}text-align:right;">Logged</th><th style="${th}">Status</th></tr>` +
    rows.map((r, i) => {
      const bg = i % 2 ? "background:#FCFCFD;" : "background:#FFFFFF;";
      const logged = r.short
        ? `<span style="color:#B42318;font-weight:700;">${hrs(r.logged)} h</span><br><span style="font-size:12px;color:#B42318;">${hrs(r.committed - r.logged)} h short</span>`
        : `<span style="color:#067647;font-weight:600;">${hrs(r.logged)} h</span>`;
      const note = r.remarks ? `<div style="margin-top:4px;font-size:12px;color:#475467;font-style:italic;">&ldquo;${esc(r.remarks)}&rdquo;</div>` : "";
      return `<tr><td style="${td}${bg}font-weight:600;">${esc(r.name)}</td>` +
        `<td style="${td}${bg}text-align:right;">${hrs(r.committed)} h</td>` +
        `<td style="${td}${bg}text-align:right;">${logged}</td>` +
        `<td style="${td}${bg}">${pill(r.status)}${note}</td></tr>`;
    }).join("") +
    `<tr><td style="${foot}">Total</td><td style="${foot}text-align:right;">${hrs(totalC)} h</td><td style="${foot}text-align:right;">${hrs(totalL)} h</td><td style="${foot}"></td></tr>` +
    `</table>`;

  const { data: settings } = await db.from("email_settings").select("*").eq("id", EMAIL_SETTINGS_ID).maybeSingle();
  const branding = brandingFromSettings(emailSettingsFromRow(settings));
  const { data: company } = await db.from("company_setting").select("\"publicAppUrl\"").maybeSingle();
  const base = String(company?.publicAppUrl || process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");

  const asOf = `Status as of ${new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Karachi" }).format(new Date())} (Pakistan time)`;
  const p = "margin:0 0 6px;font-size:15px;line-height:1.6;color:#101828;";
  const bodyHtml =
    `<p style="${p}">Here are the timesheets for the week of <strong>${day(from)} to ${day(to)}</strong>.</p>` +
    `<p style="${p}"><strong>${submitted} of ${rows.length}</strong> submitted &nbsp;&middot;&nbsp; <strong style="color:${short ? "#B42318" : "#067647"};">${short}</strong> short of their committed hours</p>` +
    `<p style="margin:0 0 6px;font-size:13px;color:#475467;">${asOf}</p>` +
    (rows.length ? table : `<p style="${p}">No one keeps a timesheet yet.</p>`);
  const plain =
    asOf + ". " +
    `Timesheets for ${day(from)} to ${day(to)}: ${submitted} of ${rows.length} submitted, ${short} short of their committed hours.\n\n` +
    rows.map((r) => `${r.name}: ${hrs(r.logged)} of ${hrs(r.committed)} h${r.short ? ` (${hrs(r.committed - r.logged)} h short)` : ""}, ${r.status}${r.remarks ? `, "${r.remarks}"` : ""}`).join("\n") +
    (rows.length ? `\nTotal: ${hrs(totalL)} of ${hrs(totalC)} h` : "");

  const { html, text } = renderDocumentEmail({
    branding,
    documentTitle: `Weekly timesheets, ${day(from)} to ${day(to)}`,
    message: plain,
    trustedHtml: bodyHtml,
    summary: [
      { label: "Committed", value: `${hrs(totalC)} h` },
      { label: "Logged", value: `${hrs(totalL)} h`, emphasis: true },
      { label: "Submitted", value: `${submitted} of ${rows.length}` },
      { label: "Short weeks", value: String(short) },
    ],
    action: base ? { label: "Open my timesheet", url: `${base}/timesheets` } : undefined,
    senderName: `${branding.companyName} CRM`,
  });

  // Every active employee and CRM Admin, but not Super Admins (permission "*").
  // Each address once.
  const seen = new Set<string>();
  const recipients = (users ?? [])
    .filter((u) => {
      const role = (Array.isArray(u.role) ? u.role[0] : u.role) as { permissions?: string[] } | null;
      const perms = role?.permissions ?? [];
      if (perms.includes("*")) return false;
      return perms.includes("all:except-delete") || (u.userType ?? "INTERNAL") === "INTERNAL";
    })
    .map((u) => ({ id: String(u.id), to: String(u.notificationEmail || u.email) }))
    .filter((u) => {
      const k = u.to.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

  return { subject: `Weekly timesheets: ${day(from)} to ${day(to)}`, html, text, rows, recipients };
}

export async function sendTimesheetReport(): Promise<{ sent: number; failed: number; errors: string[] }> {
  const db = supabaseAdmin();
  const { subject, html, text, recipients } = await buildTimesheetReport();
  const key = process.env.RESEND_API_KEY;
  const fromAddress = process.env.EMAIL_FROM ?? "BabulTech CRM <onboarding@resend.dev>";
  const result = { sent: 0, failed: 0, errors: [] as string[] };
  for (const u of recipients) {
    if (!u.to || isReservedAddress(u.to)) continue;
    const rowId = randomUUID();
    const now = new Date().toISOString();
    await db.from("email").insert({
      id: rowId, updatedAt: now, direction: "OUTBOUND", subject, fromAddress, toAddresses: [u.to], bodyHtml: html, bodyText: text,
      relatedEntityType: "User", relatedEntityId: u.id, sentReceivedAt: now, status: key ? "DRAFT" : "FAILED", hasAttachments: false,
    });
    if (!key) { result.failed++; result.errors.push("Email is not set up on this server (RESEND_API_KEY)."); continue; }
    const sent = await new Resend(key, "Weekly timesheets").emails.send({ from: fromAddress, to: [u.to], subject, html, text });
    await db.from("email").update(sent.error ? { status: "FAILED", updatedAt: new Date().toISOString() } : { status: "SENT", messageId: sent.data?.id ?? null, updatedAt: new Date().toISOString() }).eq("id", rowId);
    if (sent.error) { result.failed++; result.errors.push(`${u.to}: ${sent.error.message}`); } else result.sent++;
  }
  return result;
}
