"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Bell, CalendarPlus, ChevronLeft, ChevronRight, Clock, Mail, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { Alert, Badge, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { FormDialog } from "@/components/form-dialog";
import { softReload } from "@/components/soft-navigation";
import { cn } from "@/lib/utils";
import { TASK_TYPE_LABELS } from "@/lib/prospect-outreach";
import { dayKeyIn, offsetLabel } from "@/lib/zoned-time";
import {
  getOutreachTaskForm, saveOutreachTask, searchTaskProspects,
  type OutreachTaskForm, type ReminderChannel, type TaskReminderInput,
} from "@/server/outreach-tasks";

// Any time of day, every 30 minutes.
const SLOT_START = 0;
const SLOT_END = 24 * 60;
const PRESETS = [0, 10, 30, 60, 1440, 2880];
const DEFAULT_REMINDERS: TaskReminderInput[] = [{ offsetMinutes: 30, channel: "BOTH" }];

const keyOf = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const slotLabel = (min: number) => {
  const h = Math.floor(min / 60), mm = min % 60;
  return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};
const reminderText = (r: TaskReminderInput, allDay: boolean) =>
  r.offsetMinutes === 0 ? (allDay ? "9 am on the day" : "At the due time") : `${offsetLabel(r.offsetMinutes)} before${allDay ? " 9 am" : ""}`;

/**
 * Add or edit an outreach task: pick a day on the calendar, a time (or all
 * day), then the details, reminders (bell, email or both) and whether it goes
 * on the assignee's calendar.
 */
export function OutreachTaskButton({
  prospectId, prospectName, campaignId, taskId, label = "Add task", size = "sm", variant = "outline",
}: {
  prospectId?: string | null;
  prospectName?: string | null;
  campaignId?: string | null;
  /** Edit this task instead of adding one. */
  taskId?: string;
  label?: string;
  size?: "sm" | "default";
  variant?: "outline" | "default" | "ghost";
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<OutreachTaskForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoad] = useTransition();
  const [saving, startSave] = useTransition();

  const [step, setStep] = useState<1 | 2>(1);
  const [date, setDate] = useState<string | null>(null);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [allDay, setAllDay] = useState(false);
  // 24 hours of slots: open the list at the chosen time, else 9 am or the next one still ahead today.
  const slotList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!slotList.current || !date || !form) return;
    const isToday = date === dayKeyIn(new Date(), form.timeZone);
    const next = isToday ? Math.ceil((minutesNow(form.timeZone) + 1) / 30) * 30 : 9 * 60;
    const target = minutes ?? Math.min(next, SLOT_END - 30);
    const el = slotList.current.querySelector<HTMLElement>(`[data-min="${target}"]`);
    if (el) slotList.current.scrollTop = el.offsetTop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, allDay, form?.timeZone]);
  const [title, setTitle] = useState("");
  const [type, setType] = useState("call_lead");
  const [priority, setPriority] = useState("medium");
  const [notes, setNotes] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [prospect, setProspect] = useState<{ id: string; name: string } | null>(prospectId ? { id: prospectId, name: prospectName ?? "" } : null);
  const [reminders, setReminders] = useState<TaskReminderInput[]>(DEFAULT_REMINDERS);
  const [onCalendar, setOnCalendar] = useState(true);
  const [calendarTouched, setCalendarTouched] = useState(false);

  function openDialog() {
    setOpen(true); setError(null); setStep(1); setForm(null);
    startLoad(async () => {
      const r = await getOutreachTaskForm(taskId ?? null);
      if (!r.ok) return setError(r.error);
      setForm(r.data);
      const t = r.data.task;
      if (t) {
        setDate(t.date); setMinutes(t.minutes); setAllDay(t.minutes === null);
        setTitle(t.title); setType(t.type); setPriority(t.priority); setNotes(t.notes ?? "");
        setAssignedTo(t.assignedTo ?? r.data.meId);
        setProspect(t.prospectId ? { id: t.prospectId, name: t.prospectName ?? "" } : null);
        setReminders(t.reminders.length ? t.reminders : []);
        setOnCalendar(t.onCalendar); setCalendarTouched(true);
        setStep(2);
      } else {
        setDate(null); setMinutes(null); setAllDay(false);
        setTitle(""); setType("call_lead"); setPriority("medium"); setNotes("");
        setAssignedTo(r.data.meId); setReminders(DEFAULT_REMINDERS);
        setOnCalendar(true); setCalendarTouched(false);
      }
    });
  }

  // Timed tasks go on the calendar by default; all-day ones only when ticked.
  useEffect(() => { if (!calendarTouched) setOnCalendar(!allDay); }, [allDay, calendarTouched]);

  function save() {
    if (!form || !date) return setError("Pick a date.");
    if (!allDay && minutes === null) return setError("Pick a time, or choose All day.");
    startSave(async () => {
      setError(null);
      const r = await saveOutreachTask({
        id: taskId ?? null, title, type: type as never, priority: priority as never, notes,
        prospectId: prospect?.id ?? null, campaignId: campaignId ?? null, assignedTo,
        date, minutes: allDay ? null : minutes, timeZone: form.timeZone, onCalendar, reminders,
      });
      if (!r.ok) return setError(r.error);
      setOpen(false);
      softReload();
    });
  }

  const whenText = date
    ? `${new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`))}${allDay ? ", all day" : minutes !== null ? `, ${slotLabel(minutes)}` : ""}`
    : null;
  const Icon = taskId ? Pencil : Plus;

  return (
    <>
      <Button size={size} variant={variant} onClick={openDialog} aria-label={taskId ? "Edit task" : undefined}>
        <Icon className="h-4 w-4" />{label && ` ${label}`}
      </Button>
      <FormDialog open={open} onOpenChange={setOpen} title={taskId ? "Edit task" : "New outreach task"} description={prospect?.name || undefined} className="max-w-3xl">
        <div className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          {loading || !form ? (
            !error && <p className="text-sm text-muted-foreground">Loading…</p>
          ) : step === 1 ? (
            <>
              <TaskCalendar timeZone={form.timeZone} busyDays={form.busyDays} date={date} onDate={(d) => setDate(d)} />
              {date && (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-semibold">Time</span>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> All day / no set time
                    </label>
                  </div>
                  {!allDay && (
                    <div ref={slotList} className="relative grid max-h-48 grid-cols-3 gap-1.5 overflow-y-auto sm:grid-cols-6">
                      {Array.from({ length: (SLOT_END - SLOT_START) / 30 }, (_, i) => SLOT_START + i * 30).map((m) => {
                        const past = date === dayKeyIn(new Date(), form.timeZone) && m <= minutesNow(form.timeZone);
                        return (
                          <button key={m} data-min={m} type="button" disabled={past} onClick={() => setMinutes(m)}
                            className={cn("rounded-md border px-2 py-1.5 text-sm", past && "cursor-not-allowed opacity-40",
                              minutes === m ? "border-primary bg-primary text-primary-foreground" : !past && "hover:border-primary hover:text-primary")}>
                            {slotLabel(m)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between gap-3 border-t pt-3">
                <span className="text-sm text-muted-foreground">{whenText ?? "Pick the day the task is due."} <span className="text-xs">({form.timeZone.replace(/_/g, " ")})</span></span>
                <Button disabled={!date || (!allDay && minutes === null)} onClick={() => { setError(null); setStep(2); }}>Next</Button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
                <Clock className="h-4 w-4 text-muted-foreground" />
                <span className="font-medium">{whenText}</span>
                <button type="button" className="ml-auto text-primary hover:underline" onClick={() => setStep(1)}>Change</button>
              </div>
              {!prospectId && !taskId && <ProspectPicker value={prospect} onChange={setProspect} />}
              <Field label="Task" required>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder="Call back after the demo" autoFocus />
              </Field>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Kind">
                  <Select value={type} onChange={(e) => setType(e.target.value)}>
                    {Object.entries(TASK_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </Select>
                </Field>
                <Field label="Priority">
                  <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
                    <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
                  </Select>
                </Field>
                <Field label="Assign to">
                  <Select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
                    {form.assignees.map((a) => <option key={a.id} value={a.id}>{a.id === form.meId ? `${a.name} (me)` : a.name}</option>)}
                  </Select>
                </Field>
              </div>
              <Field label="Notes">
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="What to say, what to send, who to ask for" />
              </Field>
              <RemindersEditor value={reminders} onChange={setReminders} allDay={allDay} />
              <label className="flex items-start gap-2 rounded-md border p-3 text-sm">
                <input type="checkbox" className="mt-0.5" checked={onCalendar} onChange={(e) => { setOnCalendar(e.target.checked); setCalendarTouched(true); }} />
                <span>
                  <span className="flex items-center gap-1.5 font-medium"><CalendarPlus className="h-4 w-4" /> Add to {assignedTo === form.meId ? "my" : "their"} calendar</span>
                  <span className="block text-xs text-muted-foreground">Emails a calendar invitation (Google, Outlook, Apple). It moves if you change the time and comes off when the task is done.</span>
                </span>
              </label>
              <div className="flex justify-between gap-3 border-t pt-3">
                <Button variant="outline" onClick={() => setStep(1)}>Back</Button>
                <Button onClick={save} disabled={saving || !title.trim()}>{saving ? "Saving…" : taskId ? "Save changes" : "Create task"}</Button>
              </div>
            </>
          )}
        </div>
      </FormDialog>
    </>
  );
}

function minutesNow(timeZone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return Number(p.hour) * 60 + Number(p.minute);
}

function TaskCalendar({ timeZone, busyDays, date, onDate }: { timeZone: string; busyDays: Record<string, number>; date: string | null; onDate: (d: string) => void }) {
  const today = dayKeyIn(new Date(), timeZone);
  const [ty, tm] = today.split("-").map(Number);
  const [view, setView] = useState(() => {
    const [y, m] = (date ?? today).split("-").map(Number);
    return { y, m: m - 1 };
  });
  const first = new Date(Date.UTC(view.y, view.m, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate();
  const atStart = view.y === ty && view.m === tm - 1;
  return (
    <div className="mx-auto max-w-md">
      <div className="mb-2 flex items-center justify-between">
        <Button type="button" size="sm" variant="ghost" disabled={atStart} onClick={() => setView((v) => (v.m ? { y: v.y, m: v.m - 1 } : { y: v.y - 1, m: 11 }))} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button>
        <span className="text-sm font-semibold">{new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(first)}</span>
        <Button type="button" size="sm" variant="ghost" onClick={() => setView((v) => (v.m === 11 ? { y: v.y + 1, m: 0 } : { y: v.y, m: v.m + 1 }))} aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
        {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => <div key={d} className="py-1">{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: lead }).map((_, i) => <div key={`b${i}`} />)}
        {Array.from({ length: days }).map((_, i) => {
          const k = keyOf(view.y, view.m, i + 1);
          const past = k < today;
          const sel = k === date;
          const n = busyDays[k] ?? 0;
          return (
            <button key={k} type="button" disabled={past} onClick={() => onDate(k)} title={n ? `${n} open task${n > 1 ? "s" : ""} due` : undefined}
              className={cn("relative flex h-10 flex-col items-center justify-center rounded-md text-sm",
                past && "cursor-not-allowed text-muted-foreground/40", !past && !sel && "hover:bg-accent",
                k === today && !sel && "font-semibold text-primary", sel && "bg-primary font-semibold text-primary-foreground")}>
              {i + 1}
              {n > 0 && !past && <span className={cn("absolute bottom-1 h-1 w-1 rounded-full", sel ? "bg-primary-foreground" : "bg-amber-500")} />}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-center text-xs text-muted-foreground"><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle" /> days you already have tasks due</p>
    </div>
  );
}

const CHANNELS: { value: ReminderChannel; label: string }[] = [
  { value: "BOTH", label: "Bell and email" },
  { value: "BELL", label: "Bell only" },
  { value: "EMAIL", label: "Email only" },
];

function RemindersEditor({ value, onChange, allDay }: { value: TaskReminderInput[]; onChange: (v: TaskReminderInput[]) => void; allDay: boolean }) {
  const [customN, setCustomN] = useState("2");
  const [customUnit, setCustomUnit] = useState("60");
  const used = new Set(value.map((r) => r.offsetMinutes));
  const add = (m: number) => { if (!used.has(m) && value.length < 10) onChange([...value, { offsetMinutes: m, channel: "BOTH" as ReminderChannel }].sort((a, b) => a.offsetMinutes - b.offsetMinutes)); };
  return (
    <Field label="Reminders">
      <div className="space-y-2">
        {value.length === 0 && <p className="text-sm text-muted-foreground">No reminders. Add one below.</p>}
        {value.map((r, i) => (
          <div key={r.offsetMinutes} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
            <Bell className="h-4 w-4 text-muted-foreground" />
            <span className="flex-1 text-sm font-medium">{reminderText(r, allDay)}</span>
            <Select value={r.channel} className="h-8 w-40" onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, channel: e.target.value as ReminderChannel } : x)))}>
              {CHANNELS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
            <button type="button" aria-label="Remove reminder" className="text-muted-foreground hover:text-destructive" onClick={() => onChange(value.filter((_, j) => j !== i))}>
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.filter((m) => !used.has(m)).map((m) => (
            <button key={m} type="button" onClick={() => add(m)} className="rounded-full border px-2.5 py-1 text-xs hover:border-primary hover:text-primary">
              + {m === 0 ? (allDay ? "9 am on the day" : "At due time") : `${offsetLabel(m)} before`}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Custom:</span>
          <Input type="number" min={1} max={30} value={customN} onChange={(e) => setCustomN(e.target.value)} className="h-8 w-16" />
          <Select value={customUnit} onChange={(e) => setCustomUnit(e.target.value)} className="h-8 w-28">
            <option value="1">minutes</option><option value="60">hours</option><option value="1440">days</option>
          </Select>
          <span className="text-muted-foreground">before</span>
          <Button type="button" size="sm" variant="outline" onClick={() => { const m = Math.round(Number(customN) * Number(customUnit)); if (m > 0 && m <= 43200) add(m); }}>Add</Button>
        </div>
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Mail className="h-3 w-3" /> Reminders go to the person the task is assigned to.{allDay ? " For an all-day task they count back from 9 am on the day." : ""}
        </p>
      </div>
    </Field>
  );
}

function ProspectPicker({ value, onChange }: { value: { id: string; name: string } | null; onChange: (v: { id: string; name: string } | null) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ id: string; name: string; detail: string | null }[] | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => {
    if (q.trim().length < 2) { setFound(null); return; }
    const t = setTimeout(() => start(async () => setFound(await searchTaskProspects(q))), 250);
    return () => clearTimeout(t);
  }, [q]);
  if (value) {
    return (
      <Field label="Prospect">
        <div className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
          <Badge tone="neutral">Prospect</Badge><span className="flex-1 font-medium">{value.name}</span>
          <button type="button" aria-label="Remove prospect" onClick={() => onChange(null)} className="text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
        </div>
      </Field>
    );
  }
  return (
    <Field label="Prospect (optional)">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by business name, or leave blank for a general task" className="pl-8" />
        {(busy || found) && (
          <div className="absolute z-10 mt-1 max-h-56 w-full divide-y overflow-y-auto rounded-md border bg-card shadow-lg">
            {busy && <div className="px-3 py-2 text-sm text-muted-foreground">Searching…</div>}
            {!busy && found && !found.length && <div className="px-3 py-2 text-sm text-muted-foreground">No prospect matches.</div>}
            {found?.map((p) => (
              <button key={p.id} type="button" onClick={() => { onChange({ id: p.id, name: p.name }); setQ(""); setFound(null); }} className="block w-full px-3 py-2 text-left hover:bg-accent">
                <span className="block text-sm font-medium">{p.name}</span>
                {p.detail && <span className="block text-xs text-muted-foreground">{p.detail}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    </Field>
  );
}
