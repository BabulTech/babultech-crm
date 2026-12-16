"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Field, Input, Select, Textarea } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/utils";
import { AddToCalendar } from "@/components/add-to-calendar";
import { OutreachTaskButton } from "@/components/outreach-task-dialog";
import { TaskWhen } from "@/components/task-when";
import { ColoredBadge, ColoredSelect, useCampaignStatuses, usePriorities } from "@/components/colored-choice";
import { ConversationNotesFields, EMPTY_NOTES, LostReasonDialog, NotesView, hasNotes, type ConversationNotes } from "@/components/conversation-notes";
import {
  ACTIVITY_LABELS, CAMPAIGN_STATUS_LABELS, CHANNELS, CHANNEL_LABELS, QUICK_LOG_ACTIONS, TASK_TYPE_LABELS,
  channelAllows, type Channel, type QuickLogAction,
} from "@/lib/prospect-outreach";
import {
  addProspectNote, addProspectsToCampaign, quickLogProspect, setCampaignPriority, setCampaignStatus, setProspectTaskDone, type QuickLogResult,
} from "@/server/prospect-campaigns";

interface Entry { campaignId: string; status: string; priority?: string | null; touchCount: number; lastContactedAt: string | null; campaign: { name: string; defaultChannel: string | null; status: string } | null }
interface Activity { id: string; type: string; channel: string | null; content: string | null; topics?: string[]; needs?: string | null; objections?: string | null; nextStep?: string | null; sentiment?: string | null; lostReason?: string | null; lesson?: string | null; occurredAt: string; actor: string | null; person: { name: string; role: string | null } | null; campaign: string | null }
interface Task { id: string; title: string; type: string; dueDate: string; priority: string; status: string; assignee: string | null; meetingAt?: string | null; durationMinutes?: number | null; dueAt?: string | null; notes?: string | null; onCalendar?: boolean; reminders?: number[] }

/** Touches that are a real conversation: the notes open for them. */
const NOTE_ACTIONS: QuickLogAction[] = ["CALL_CONNECTED", "EMAIL_REPLY", "MEETING_BOOKED"];
/** Statuses that ask why first. */
const LOST = ["lost", "no_fit"];

/** Fetches the page's data again in place: no reload, nothing flashes. */
function useReload() {
  const router = useRouter();
  return () => router.refresh();
}

/** Working a prospect in a campaign: status, Quick log, and what happens next. */
export function OutreachPanel({ prospectId, entries, campaignId, people, campaigns, nextHref, canWrite }: {
  prospectId: string;
  entries: Entry[];
  campaignId: string | null;
  people: { id: string; name: string; role: string | null; isPrimary: boolean }[];
  campaigns: { id: string; name: string }[];
  /** The same Next as the page header: within the list this was opened from. */
  nextHref: string | null;
  canWrite: boolean;
}) {
  const reload = useReload();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const entry = entries.find((e) => e.campaignId === campaignId) ?? entries[0] ?? null;
  // Shown at once; the save happens behind it, and a refusal puts it back.
  const [status, setStatus] = useState(entry?.status ?? "");
  useEffect(() => setStatus(entry?.status ?? ""), [entry?.status]);
  const [priority, setPriority] = useState(entry?.priority ?? "");
  useEffect(() => setPriority(entry?.priority ?? ""), [entry?.priority]);
  const priorities = usePriorities(entry?.priority ?? null);
  const statuses = useCampaignStatuses(entry?.status ?? null);
  const fixed = (entry?.campaign?.defaultChannel ?? null) as Channel | null;
  const [channel, setChannel] = useState<Channel | "">(fixed ?? "");
  const primary = people.filter((p) => p.isPrimary);
  const [personId, setPersonId] = useState(primary.length === 1 ? primary[0].id : people.length === 1 ? people[0].id : "");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<(QuickLogResult & { action: QuickLogAction }) | null>(null);
  const [addTo, setAddTo] = useState("");
  // Booking a meeting asks for its time first.
  const [booking, setBooking] = useState(false);
  const [meetingAt, setMeetingAt] = useState("");
  const [minutes, setMinutes] = useState("30");
  // What was discussed: asked for on a real conversation, offered on any touch.
  const [notes, setNotes] = useState<ConversationNotes>(EMPTY_NOTES);
  const [showNotes, setShowNotes] = useState(false);
  const [askNotesFor, setAskNotesFor] = useState<QuickLogAction | null>(null);
  // Lost / No fit asks why first.
  const [lostAsk, setLostAsk] = useState<string | null>(null);

  const switchCampaign = (id: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("campaign", id);
    window.location.assign(url.toString());
  };

  function log(action: QuickLogAction) {
    if (!entry) return;
    if (action === "MEETING_BOOKED" && !booking) { setBooking(true); setShowNotes(true); return; }
    if (action === "MEETING_BOOKED" && !meetingAt) { setError("Meeting time: choose a date and time."); return; }
    // A conversation: open the notes once, so what was said is not lost.
    if (NOTE_ACTIONS.includes(action) && !showNotes) { setShowNotes(true); setAskNotesFor(action); return; }
    setError(null);
    start(async () => {
      const r = await quickLogProspect({
        prospectId, campaignId: entry.campaignId, action, channel: (fixed ?? channel) || null, personId: personId || null, note,
        // The browser reads the box in the person's own time zone.
        ...(action === "MEETING_BOOKED" ? { meetingAt: new Date(meetingAt).toISOString(), durationMinutes: Number(minutes) } : {}),
        ...(showNotes && hasNotes(notes) ? { topics: notes.topics, needs: notes.needs, objections: notes.objections, nextStep: notes.nextStep, sentiment: notes.sentiment } : {}),
      });
      if (!r.ok) { setError(r.error); return; }
      setNote("");
      setNotes(EMPTY_NOTES);
      setShowNotes(false);
      setAskNotesFor(null);
      setBooking(false);
      setResult({ ...r.data, action });
    });
  }

  if (!entry) {
    return (
      <Card>
        <CardHeader><CardTitle>Outreach</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">This prospect is not in an outreach campaign yet. Calls and emails are logged within a campaign.</p>
          {error && <Alert tone="danger">{error}</Alert>}
          {canWrite && campaigns.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Select aria-label="Campaign to add to" value={addTo} onChange={(e) => setAddTo(e.target.value)} className="w-64">
                <option value="">Choose a campaign…</option>
                {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
              <Button disabled={pending || !addTo} onClick={() => start(async () => {
                const r = await addProspectsToCampaign(addTo, [prospectId]);
                if (r.ok) switchCampaign(addTo); else setError(r.error);
              })}>Add to campaign</Button>
            </div>
          )}
        </CardContent>
      </Card>
    );
  }

  const actions = QUICK_LOG_ACTIONS.filter((a) => channelAllows(((fixed ?? channel) || null) as Channel | null, a));

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle>Outreach</CardTitle>
        {entries.length > 1 ? (
          <Select aria-label="Working in campaign" value={entry.campaignId} onChange={(e) => switchCampaign(e.target.value)} className="h-8 w-64">
            {entries.map((e) => <option key={e.campaignId} value={e.campaignId}>{e.campaign?.name}</option>)}
          </Select>
        ) : <span className="text-sm text-muted-foreground">{entry.campaign?.name}</span>}
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}

        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted-foreground">Status</span>
          {canWrite ? (
            <ColoredSelect aria-label="Status in this campaign" value={status} className="w-56" options={statuses}
              onChange={(next) => {
                setError(null);
                if (LOST.includes(next)) { setLostAsk(next); return; }
                setStatus(next);
                start(async () => { const r = await setCampaignStatus(entry.campaignId, prospectId, next); if (r.ok) reload(); else { setStatus(entry.status); setError(r.error); } });
              }}            />
          ) : <ColoredBadge option={statuses.find((s) => s.value === status)} />}
          <span className="text-muted-foreground">Priority</span>
          {canWrite ? (
            <ColoredSelect aria-label="Priority in this campaign" value={priority} className="w-40" options={priorities} empty="No priority"
              onChange={(next) => {
                setPriority(next);
                setError(null);
                start(async () => { const r = await setCampaignPriority(entry.campaignId, prospectId, next || null); if (r.ok) reload(); else { setPriority(entry.priority ?? ""); setError(r.error); } });
              }}            />
          ) : <ColoredBadge option={priorities.find((p) => p.value === priority)} fallback="No priority" />}
          <span className="text-muted-foreground">{entry.touchCount} touch{entry.touchCount === 1 ? "" : "es"} · last {entry.lastContactedAt ? formatDateTime(entry.lastContactedAt) : "never"}</span>
        </div>

        {result ? (
          <Alert tone="success">
            <p className="font-medium">{ACTIVITY_LABELS[result.action]} logged.</p>
            {result.taskCreated && <p>Follow-up task: {result.taskCreated}.</p>}
            {result.warnings.map((w) => <p key={w}>{w}</p>)}
            {result.meeting && (
              <div className="mt-2">
                <p className="mb-1">{result.meeting.title}, {formatDateTime(result.meeting.start)} for {result.meeting.minutes} minutes.</p>
                <AddToCalendar uid={result.meeting.taskId ?? prospectId} event={{ title: result.meeting.title, start: result.meeting.start, minutes: result.meeting.minutes, details: result.meeting.details, location: result.meeting.location }} />
              </div>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              {result.suggestion && canWrite && (
                <Button size="sm" disabled={pending} onClick={() => start(async () => {
                  const r = await setCampaignStatus(entry.campaignId, prospectId, result.suggestion!);
                  if (r.ok) { setResult(null); reload(); } else setError(r.error);
                })}>Move to {statuses.find((s) => s.value === result.suggestion)?.label ?? CAMPAIGN_STATUS_LABELS[result.suggestion]}</Button>
              )}
              {nextHref && <Button size="sm" variant="outline" asChild><a href={nextHref}>Next prospect ▶</a></Button>}
              <Button size="sm" variant="ghost" onClick={() => { setResult(null); reload(); }}>Done</Button>
            </div>
          </Alert>
        ) : canWrite && (
          <div className="space-y-3 rounded-md border bg-muted/20 p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Channel">
                {fixed ? <p className="pt-2 text-sm">{CHANNEL_LABELS[fixed]} <span className="text-muted-foreground">(set by the campaign)</span></p> : (
                  <Select aria-label="Channel" value={channel} onChange={(e) => setChannel(e.target.value as Channel | "")}>
                    <option value="">Not stated</option>
                    {CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Spoke to">
                <Select aria-label="Person contacted" value={personId} onChange={(e) => setPersonId(e.target.value)}>
                  <option value="">The business</option>
                  {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.role ? `, ${p.role}` : ""}</option>)}
                </Select>
              </Field>
            </div>
            <Textarea aria-label="Note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What happened, in a line (optional)" />
            {showNotes ? (
              <>
                {askNotesFor && (
                  <Alert tone="info">Note what was discussed, then press <strong>{ACTIVITY_LABELS[askNotesFor]}</strong> again. Everything here is optional.</Alert>
                )}
                <ConversationNotesFields value={notes} onChange={setNotes} />
              </>
            ) : (
              <button type="button" className="text-sm text-primary hover:underline" onClick={() => setShowNotes(true)}>+ Add what was discussed</button>
            )}
            {booking && (
              <div className="flex flex-wrap items-end gap-3 rounded-md border border-dashed bg-background p-3">
                <Field label="Meeting on" required>
                  <Input type="datetime-local" aria-label="Meeting date and time" value={meetingAt} onChange={(e) => setMeetingAt(e.target.value)} />
                </Field>
                <Field label="Length">
                  <Select aria-label="Meeting length" value={minutes} onChange={(e) => setMinutes(e.target.value)} className="w-32">
                    {[15, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m} minutes</option>)}
                  </Select>
                </Field>
                <Button size="sm" disabled={pending || !meetingAt} onClick={() => log("MEETING_BOOKED")}>Log the meeting</Button>
                <Button size="sm" variant="ghost" onClick={() => setBooking(false)}>Cancel</Button>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {actions.map((a) => (
                <Button key={a} size="sm" variant={a === "CALL_CONNECTED" || a === "MEETING_BOOKED" ? "default" : "outline"} disabled={pending} onClick={() => log(a)}>
                  {ACTIVITY_LABELS[a]}
                </Button>
              ))}
            </div>
          </div>
        )}
        <LostReasonDialog open={!!lostAsk} statusLabel={statuses.find((s) => s.value === lostAsk)?.label ?? "lost"} pending={pending}
          onCancel={() => setLostAsk(null)}
          onConfirm={(lost) => {
            const next = lostAsk!;
            setLostAsk(null);
            setStatus(next);
            start(async () => { const r = await setCampaignStatus(entry.campaignId, prospectId, next, null, lost); if (r.ok) reload(); else { setStatus(entry.status); setError(r.error); } });
          }} />
      </CardContent>
    </Card>
  );
}

/** Everything logged on the prospect, newest first, with a box to add a note. */
export function OutreachHistory({ prospectId, campaignId, activities, canWrite }: { prospectId: string; campaignId: string | null; activities: Activity[]; canWrite: boolean }) {
  const statuses = useCampaignStatuses();
  const reload = useReload();
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Card>
      <CardHeader><CardTitle>History</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {error && <Alert tone="danger">{error}</Alert>}
        {canWrite && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await addProspectNote(prospectId, campaignId, note); if (r.ok) reload(); else setError(r.error); }); }}>
            <Input aria-label="New note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note" />
            <Button type="submit" disabled={pending || !note.trim()}>Add</Button>
          </form>
        )}
        {activities.length === 0 ? <p className="text-sm text-muted-foreground">Nothing logged yet.</p> : (
          <ul className="divide-y text-sm">
            {activities.map((a) => (
              <li key={a.id} className="py-2">
                <p>
                  <span className="font-medium">{ACTIVITY_LABELS[a.type] ?? a.type}</span>
                  {a.channel && <span className="text-muted-foreground"> · {CHANNEL_LABELS[a.channel as Channel] ?? a.channel}</span>}
                  {a.person && <span className="text-muted-foreground"> · {a.person.name}{a.person.role ? ` (${a.person.role})` : ""}</span>}
                </p>
                {a.content && <p className="mt-0.5 whitespace-pre-wrap">{a.type === "STATUS_CHANGED" ? a.content.replace(/^([a-z0-9_]+) → ([a-z0-9_]+)/, (_, from: string, to: string) => `${statuses.find((s) => s.value === from)?.label ?? from} → ${statuses.find((s) => s.value === to)?.label ?? to}`) : a.content}</p>}
                <NotesView n={a} />
                <p className="mt-0.5 text-xs text-muted-foreground">{[a.actor, formatDateTime(a.occurredAt), a.campaign].filter(Boolean).join(" · ")}</p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** The prospect's tasks: tick one off, or add another. */
export function ProspectTasks({ prospectId, prospectName, campaignId, tasks, canWrite }: { prospectId: string; prospectName?: string; campaignId: string | null; tasks: Task[]; canWrite: boolean }) {
  const reload = useReload();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle>Tasks</CardTitle>
        {canWrite && <OutreachTaskButton prospectId={prospectId} prospectName={prospectName} campaignId={campaignId} />}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {error && <Alert tone="danger">{error}</Alert>}
        {tasks.length === 0 ? <p className="text-muted-foreground">No tasks.</p> : tasks.map((t) => (
          <label key={t.id} className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={t.status === "done"} disabled={!canWrite || pending}
              onChange={(e) => start(async () => { const r = await setProspectTaskDone(t.id, e.target.checked); if (r.ok) reload(); else setError(r.error); })} />
            <span className={t.status === "done" ? "text-muted-foreground line-through" : ""}>
              {t.title}
              <span className={`block text-xs ${t.status === "open" && t.dueDate < today ? "text-destructive" : "text-muted-foreground"}`}>
                {t.meetingAt ? `Meeting ${formatDateTime(t.meetingAt)}, ${t.durationMinutes ?? 30} min` : <>{TASK_TYPE_LABELS[t.type] ?? t.type} · due <TaskWhen dueDate={t.dueDate} dueAt={t.dueAt} /></>}{t.assignee ? ` · ${t.assignee}` : ""}
                {t.status === "open" && <TaskBadges reminders={t.reminders} onCalendar={t.onCalendar} />}
              </span>
              {t.notes && <span className="mt-0.5 block whitespace-pre-wrap text-xs text-muted-foreground">{t.notes}</span>}
              {t.meetingAt && t.status === "open" && (
                <span className="mt-1 block">
                  <AddToCalendar uid={t.id} event={{ title: t.title, start: t.meetingAt, minutes: t.durationMinutes ?? 30, }} crmPath={`/prospects/${prospectId}`} />
                </span>
              )}
            </span>
            {canWrite && t.status === "open" && !t.meetingAt && <span className="ml-auto"><OutreachTaskButton taskId={t.id} prospectId={prospectId} prospectName={prospectName} campaignId={campaignId} label="" variant="ghost" /></span>}
          </label>
        ))}
      </CardContent>
    </Card>
  );
}

/** The bell and calendar markers on an open task. */
function TaskBadges({ reminders, onCalendar }: { reminders?: number[]; onCalendar?: boolean }) {
  if (!reminders?.length && !onCalendar) return null;
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {reminders?.length ? <span title="Reminders">🔔 {reminders.map((m) => (m === 0 ? "at due" : offsetShort(m))).join(", ")}</span> : null}
      {onCalendar && <span title="On the calendar">📅 on calendar</span>}
    </span>
  );
}
function offsetShort(m: number) {
  return m % 1440 === 0 ? `${m / 1440}d` : m % 60 === 0 ? `${m / 60}h` : `${m}m`;
}
