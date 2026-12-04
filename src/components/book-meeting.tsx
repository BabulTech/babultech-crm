"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CalendarPlus, ChevronLeft, ChevronRight, X, Video, Phone, MapPin, Clock, Users, Search } from "lucide-react";
import { Alert, Badge, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { FormDialog } from "@/components/form-dialog";
import { softReload } from "@/components/soft-navigation";
import { cn } from "@/lib/utils";
import {
  bookMeeting, cancelMeeting, getBookingContext, rescheduleMeeting, searchMeetingPeople, searchMeetingTargets,
  type BookingContext, type MeetingEntity, type MeetingPerson, type MeetingRow, type MeetingTarget,
} from "@/server/meetings";

// ---------------------------------------------------------------------------
// Time helpers: wall-clock times in a chosen zone, sent to the server as UTC.
// ---------------------------------------------------------------------------

// Any time of day: the meeting may be with someone on the other side of the world.
const SLOT_START = 0;
const SLOT_END = 24 * 60; // last slot starts 11:30 pm
const SLOT_STEP = 30;
const TIME_STEP = 15; // Set times: start and end in 15-minute steps
const MAX_MINUTES = 600; // the longest meeting the server accepts
const DURATIONS = [15, 30, 45, 60, 90];

/** Minutes the zone is ahead of UTC at that instant. */
function offsetMinutes(at: Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** "2026-11-30" + 570 minutes in the zone → the UTC instant. */
function zoned(dateKey: string, minutes: number, timeZone: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, 0, minutes));
  const first = new Date(guess.getTime() - offsetMinutes(guess, timeZone) * 60_000);
  return new Date(guess.getTime() - offsetMinutes(first, timeZone) * 60_000);
}

function todayKey(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

const keyOf = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
/** "9:30 am"; past midnight it says so: "12:30 am (next day)". */
const slotLabel = (min: number) => {
  const day = Math.floor(min / 1440), t = min % 1440;
  const h = Math.floor(t / 60), mm = t % 60;
  return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${h < 12 ? "am" : "pm"}${day ? " (next day)" : ""}`;
};
const lengthLabel = (m: number) => [Math.floor(m / 60) && `${Math.floor(m / 60)} h`, m % 60 && `${m % 60} min`].filter(Boolean).join(" ");

/** The zones offered: Pakistan, India, the Middle East, Canada, the US and Europe. */
const ZONE_GROUPS: [string, [string, string][]][] = [
  ["Pakistan", [["Asia/Karachi", "Karachi"]]],
  ["India", [["Asia/Kolkata", "India (Kolkata)"]]],
  ["Middle East", [
    ["Asia/Dubai", "Dubai"], ["Asia/Riyadh", "Riyadh"], ["Asia/Qatar", "Qatar"], ["Asia/Kuwait", "Kuwait"], ["Asia/Bahrain", "Bahrain"],
    ["Asia/Muscat", "Muscat"], ["Asia/Amman", "Amman"], ["Asia/Beirut", "Beirut"], ["Asia/Jerusalem", "Jerusalem"], ["Europe/Istanbul", "Istanbul"],
  ]],
  ["Canada", [
    ["America/St_Johns", "St John's (Newfoundland)"], ["America/Halifax", "Halifax (Atlantic)"], ["America/Toronto", "Toronto (Eastern)"],
    ["America/Winnipeg", "Winnipeg (Central)"], ["America/Regina", "Regina (Saskatchewan)"], ["America/Edmonton", "Edmonton (Mountain)"],
    ["America/Vancouver", "Vancouver (Pacific)"],
  ]],
  ["United States", [
    ["America/New_York", "New York (Eastern)"], ["America/Chicago", "Chicago (Central)"], ["America/Denver", "Denver (Mountain)"],
    ["America/Phoenix", "Phoenix (Arizona)"], ["America/Los_Angeles", "Los Angeles (Pacific)"], ["America/Anchorage", "Anchorage (Alaska)"],
    ["Pacific/Honolulu", "Honolulu (Hawaii)"],
  ]],
  ["Europe", [
    ["Europe/London", "London"], ["Europe/Dublin", "Dublin"], ["Europe/Lisbon", "Lisbon"], ["Europe/Paris", "Paris"], ["Europe/Berlin", "Berlin"],
    ["Europe/Amsterdam", "Amsterdam"], ["Europe/Madrid", "Madrid"], ["Europe/Rome", "Rome"], ["Europe/Brussels", "Brussels"],
    ["Europe/Stockholm", "Stockholm"], ["Europe/Warsaw", "Warsaw"], ["Europe/Athens", "Athens"], ["Europe/Helsinki", "Helsinki"],
    ["Europe/Bucharest", "Bucharest"],
  ]],
];

function gmt(zone: string) {
  const m = offsetMinutes(new Date(), zone);
  const a = Math.abs(m);
  return `GMT${m < 0 ? "−" : "+"}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, "0")}` : ""}`;
}

/** The zone options, grouped. A zone outside the list (a saved meeting's, or the user's own) is kept at the top. */
function ZoneOptions({ current }: { current: string }) {
  const known = ZONE_GROUPS.some(([, zs]) => zs.some(([z]) => z === current));
  return (
    <>
      {!known && current && <option value={current}>{current.replace(/_/g, " ")} ({gmt(current)})</option>}
      {ZONE_GROUPS.map(([group, zs]) => (
        <optgroup key={group} label={group}>
          {zs.map(([z, label]) => <option key={z} value={z}>{label} ({gmt(z)})</option>)}
        </optgroup>
      ))}
    </>
  );
}

type WhenMode = "slots" | "times";

function ModeSwitch({ mode, onMode }: { mode: WhenMode; onMode: (m: WhenMode) => void }) {
  return (
    <div className="inline-flex rounded-md border p-0.5 text-sm" role="tablist" aria-label="How to choose the time">
      {([["slots", "Pick a slot"], ["times", "Set times"]] as const).map(([v, l]) => (
        <button key={v} type="button" role="tab" aria-selected={mode === v} onClick={() => onMode(v)}
          className={cn("rounded px-3 py-1", mode === v ? "bg-primary text-primary-foreground" : "hover:bg-accent")}>{l}</button>
      ))}
    </div>
  );
}

/**
 * Set times, as in Teams: a start date, a start time and an end time, any time
 * of day in 15-minute steps. The end may fall after midnight.
 */
function SetTimes({ timeZone, date, start, minutes, onChange }: {
  timeZone: string;
  date: string | null;
  start: number | null;
  minutes: number;
  onChange: (v: { date: string | null; start: number | null; minutes: number }) => void;
}) {
  const today = todayKey(timeZone);
  const starts = Array.from({ length: 1440 / TIME_STEP }, (_, i) => i * TIME_STEP);
  const s = start ?? 9 * 60;
  const ends = Array.from({ length: MAX_MINUTES / TIME_STEP }, (_, i) => s + (i + 1) * TIME_STEP);
  const past = date && start !== null && zoned(date, start, timeZone).getTime() < Date.now();
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Start date">
          <Input type="date" min={today} value={date ?? ""} onChange={(e) => onChange({ date: e.target.value || null, start: start ?? s, minutes })} />
        </Field>
        <Field label="Start time">
          <Select value={start ?? ""} onChange={(e) => onChange({ date, start: e.target.value === "" ? null : Number(e.target.value), minutes })}>
            <option value="">Choose…</option>
            {starts.map((m) => <option key={m} value={m}>{slotLabel(m)}</option>)}
          </Select>
        </Field>
        <Field label="End time">
          <Select value={s + minutes} disabled={start === null} onChange={(e) => onChange({ date, start, minutes: Number(e.target.value) - s })}>
            {ends.map((m) => <option key={m} value={m}>{slotLabel(m)} · {lengthLabel(m - s)}</option>)}
          </Select>
        </Field>
      </div>
      {past && <p className="text-sm text-destructive">That start time has already passed. Choose a later time.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The calendar and time picker, shared by booking and rescheduling.
// ---------------------------------------------------------------------------

function DateTimePicker({
  timeZone, busy, date, slot, minutes, onDate, onSlot,
}: {
  timeZone: string;
  busy: { start: string; minutes: number }[];
  date: string | null;
  slot: number | null;
  minutes: number;
  onDate: (d: string) => void;
  onSlot: (s: number) => void;
}) {
  const today = todayKey(timeZone);
  const [ty, tm] = today.split("-").map(Number);
  const [view, setView] = useState({ y: ty, m: tm - 1 });
  const first = new Date(Date.UTC(view.y, view.m, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const days = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate();
  const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(first);
  const atStart = view.y === ty && view.m === tm - 1;

  const slots = useMemo(() => {
    if (!date) return [];
    const out: { min: number; past: boolean; busy: boolean }[] = [];
    for (let min = SLOT_START; min < SLOT_END; min += SLOT_STEP) {
      const s = zoned(date, min, timeZone).getTime();
      const e = s + minutes * 60_000;
      out.push({
        min,
        past: s < Date.now(),
        busy: busy.some((b) => { const bs = new Date(b.start).getTime(); return s < bs + b.minutes * 60_000 && bs < e; }),
      });
    }
    return out;
  }, [date, timeZone, busy, minutes]);

  // All 24 hours make a long list: open it at 9 am, or the next free time today.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!date || !list.current) return;
    const firstOpen = slots.find((s) => !s.past)?.min ?? 0;
    const target = slot ?? Math.max(firstOpen, date === today ? firstOpen : 9 * 60);
    const el = list.current.querySelector<HTMLElement>(`[data-min="${target}"]`);
    if (el) list.current.scrollTop = el.offsetTop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, timeZone]);

  return (
    <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
      <div>
        <div className="mb-2 flex items-center justify-between">
          <Button type="button" size="sm" variant="ghost" disabled={atStart} onClick={() => setView((v) => (v.m ? { y: v.y, m: v.m - 1 } : { y: v.y - 1, m: 11 }))} aria-label="Previous month">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-sm font-semibold">{monthName}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => setView((v) => (v.m === 11 ? { y: v.y + 1, m: 0 } : { y: v.y, m: v.m + 1 }))} aria-label="Next month">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
          {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => <div key={d} className="py-1">{d}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: lead }).map((_, i) => <div key={`b${i}`} />)}
          {Array.from({ length: days }).map((_, i) => {
            const k = keyOf(view.y, view.m, i + 1);
            const past = k < today;
            const selected = k === date;
            return (
              <button
                key={k}
                type="button"
                disabled={past}
                onClick={() => onDate(k)}
                className={cn(
                  "h-9 rounded-md text-sm transition-colors",
                  past && "cursor-not-allowed text-muted-foreground/40",
                  !past && !selected && "hover:bg-accent",
                  k === today && !selected && "font-semibold text-primary",
                  selected && "bg-primary font-semibold text-primary-foreground",
                )}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <div className="mb-2 text-sm font-semibold">{date ? new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`)) : "Pick a date"}</div>
        {date ? (
          <div ref={list} className="relative grid max-h-72 grid-cols-2 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-1">
            {slots.map((s) => (
              <button
                key={s.min}
                data-min={s.min}
                type="button"
                disabled={s.past}
                onClick={() => onSlot(s.min)}
                title={s.busy ? "You already have a meeting at this time" : undefined}
                className={cn(
                  "rounded-md border px-2 py-1.5 text-sm transition-colors",
                  s.past && "cursor-not-allowed opacity-40",
                  !s.past && slot !== s.min && "hover:border-primary hover:text-primary",
                  s.busy && slot !== s.min && "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200",
                  slot === s.min && "border-primary bg-primary text-primary-foreground",
                )}
              >
                {slotLabel(s.min)}{s.busy ? " · busy" : ""}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Choose a day on the calendar to see the times.</p>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Book a Meeting
// ---------------------------------------------------------------------------

/**
 * With entityType and entityId (a record page) it books against that record.
 * Without them (the dashboard) it first asks who the meeting is with.
 */
export function BookMeetingButton({ entityType: fixedType, entityId: fixedId }: { entityType?: MeetingEntity; entityId?: string }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<{ entityType: MeetingEntity; entityId: string } | null>(fixedType && fixedId ? { entityType: fixedType, entityId: fixedId } : null);
  const entityType = target?.entityType;
  const entityId = target?.entityId;
  const [ctx, setCtx] = useState<BookingContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [loading, startLoad] = useTransition();
  const [pending, start] = useTransition();

  const [step, setStep] = useState<1 | 2>(1);
  const [mode, setMode] = useState<WhenMode>("slots");
  const [timeZone, setTimeZone] = useState("Asia/Karachi");
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const [minutes, setMinutes] = useState(30);
  const [title, setTitle] = useState("");
  const [agenda, setAgenda] = useState("");
  const [meetingType, setMeetingType] = useState<"ONLINE" | "PHONE" | "IN_PERSON">("ONLINE");
  const [location, setLocation] = useState("");
  const [people, setPeople] = useState<MeetingPerson[]>([]);
  const [extra, setExtra] = useState("");

  function openDialog() {
    setOpen(true); setError(null); setDone(null); setStep(1); setDate(null); setSlot(null); setMode("slots");
    if (fixedType && fixedId) load(fixedType, fixedId);
    else { setTarget(null); setCtx(null); }
  }
  function load(type: MeetingEntity, id: string) {
    setTarget({ entityType: type, entityId: id });
    setError(null);
    startLoad(async () => {
      const r = await getBookingContext(type, id);
      if (!r.ok) return setError(r.error);
      setCtx(r.data);
      setTimeZone(r.data.timeZone);
      setTitle(`Meeting with ${r.data.entityName}`);
      setPeople(r.data.defaults);
    });
  }

  function addPerson(p: MeetingPerson) {
    setPeople((list) => (list.some((x) => x.email.toLowerCase() === p.email.toLowerCase()) ? list : [...list, p]));
  }
  function addTyped() {
    const parts = extra.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
    const bad = parts.filter((p) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p));
    if (bad.length) return setError(`Not a valid email: ${bad.join(", ")}`);
    setError(null);
    parts.forEach((e) => addPerson({ name: e, email: e, kind: "EXTERNAL" }));
    setExtra("");
  }

  function submit() {
    if (!date || slot === null) return setError("Pick a date and time.");
    if (!entityType || !entityId) return setError("Choose who the meeting is with.");
    const startAt = zoned(date, slot, timeZone).toISOString();
    start(async () => {
      setError(null);
      const r = await bookMeeting({ entityType, entityId, title, agenda, startAt, durationMinutes: minutes, timeZone, meetingType, location, attendees: people });
      if (!r.ok) return setError(r.error);
      setDone(r.data.failed.length
        ? `Meeting booked. ${r.data.sent} invitation(s) sent; could not send to ${r.data.failed.join(", ")}.`
        : `Meeting booked. ${r.data.sent} invitation(s) sent, including your own copy at ${ctx?.organizer.email}.`);
      softReload();
    });
  }

  const unused = (ctx?.suggestions ?? []).filter((s) => !people.some((p) => p.email.toLowerCase() === s.email.toLowerCase()));
  const startsPast = date && slot !== null && zoned(date, slot, timeZone).getTime() < Date.now();
  const whenText = date && slot !== null && !startsPast
    ? `${new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`))}, ${slotLabel(slot)} to ${slotLabel(slot + minutes)}`
    : null;

  return (
    <>
      <Button variant="outline" onClick={openDialog}>
        <CalendarPlus className="h-4 w-4" /> Book a Meeting
      </Button>
      <FormDialog open={open} onOpenChange={setOpen} title="Book a Meeting" description={ctx ? `With ${ctx.entityName}` : undefined} className="max-w-3xl">
        <div className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          {done ? (
            <div className="space-y-4">
              <Alert tone="success">{done}</Alert>
              <div className="flex justify-end"><Button onClick={() => setOpen(false)}>Done</Button></div>
            </div>
          ) : !target ? (
            <TargetPicker onPick={(t) => load(t.entityType, t.id)} />
          ) : loading || !ctx ? (
            !error && <p className="text-sm text-muted-foreground">Loading…</p>
          ) : step === 1 ? (
            <>
              <ModeSwitch mode={mode} onMode={(m) => { setMode(m); if (m === "slots") { setSlot(null); if (!DURATIONS.includes(minutes)) setMinutes(30); } }} />
              <div className="grid gap-3 sm:grid-cols-2">
                {mode === "slots" && (
                  <Field label="Duration">
                    <Select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                      {DURATIONS.map((d) => <option key={d} value={d}>{d < 60 ? `${d} minutes` : `${d / 60} hour${d > 60 ? "s" : ""}`.replace("1.5 hours", "1½ hours")}</option>)}
                    </Select>
                  </Field>
                )}
                <Field label="Time zone">
                  <Select value={timeZone} onChange={(e) => { setTimeZone(e.target.value); if (mode === "slots") setSlot(null); }}>
                    <ZoneOptions current={timeZone} />
                  </Select>
                </Field>
              </div>
              {mode === "slots"
                ? <DateTimePicker timeZone={timeZone} busy={ctx.busy} date={date} slot={slot} minutes={minutes} onDate={(d) => { setDate(d); setSlot(null); }} onSlot={setSlot} />
                : <SetTimes timeZone={timeZone} date={date} start={slot} minutes={minutes} onChange={(v) => { setDate(v.date); setSlot(v.start); setMinutes(v.minutes); }} />}
              <div className="flex items-center justify-between gap-3 border-t pt-3">
                <span className="text-sm text-muted-foreground">
                  {!fixedType && <button type="button" className="mr-3 text-primary hover:underline" onClick={() => { setTarget(null); setCtx(null); }}>Change person</button>}
                  {whenText ?? (mode === "slots" ? "Pick a date, then a time." : "Set the date, start and end.")}
                </span>
                <Button disabled={!whenText} onClick={() => { setError(null); setStep(2); }}>Next</Button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
                <Clock className="h-4 w-4 text-muted-foreground" />
                <span className="font-medium">{whenText}</span>
                <span className="text-muted-foreground">({timeZone.replace(/_/g, " ")})</span>
                <button type="button" className="ml-auto text-primary hover:underline" onClick={() => setStep(1)}>Change</button>
              </div>
              <Field label="Title" required>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={255} />
              </Field>
              <Field label="How">
                <div className="flex flex-wrap gap-2">
                  {([["ONLINE", "Online", Video], ["PHONE", "Phone", Phone], ["IN_PERSON", "In person", MapPin]] as const).map(([v, label, Icon]) => (
                    <button key={v} type="button" onClick={() => setMeetingType(v)}
                      className={cn("flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm", meetingType === v ? "border-primary bg-primary/10 text-primary" : "hover:bg-accent")}>
                      <Icon className="h-4 w-4" /> {label}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label={meetingType === "ONLINE" ? "Meeting link" : meetingType === "PHONE" ? "Phone number" : "Address"}>
                <Input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={500}
                  placeholder={meetingType === "ONLINE" ? "https://meet.google.com/… or Zoom / Teams link" : meetingType === "PHONE" ? "Who calls whom, and the number" : "Office address"} />
              </Field>
              <Field label="Agenda">
                <Textarea value={agenda} onChange={(e) => setAgenda(e.target.value)} rows={4} placeholder={"1. Introductions\n2. Your requirements\n3. Next steps"} />
              </Field>
              <Field label="Attendees" required>
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {people.map((p) => (
                      <span key={p.email} className="inline-flex items-center gap-1 rounded-full border bg-card px-2.5 py-1 text-xs">
                        <Users className="h-3 w-3 text-muted-foreground" />
                        <span className="font-medium">{p.name}</span>
                        {p.name !== p.email && <span className="text-muted-foreground">{p.email}</span>}
                        {p.kind === "INTERNAL" && <Badge tone="neutral">Staff</Badge>}
                        <button type="button" aria-label={`Remove ${p.email}`} onClick={() => setPeople((l) => l.filter((x) => x.email !== p.email))} className="ml-0.5 text-muted-foreground hover:text-foreground">
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    {!people.length && <span className="text-sm text-muted-foreground">No one yet. This record has no email address; add someone below.</span>}
                  </div>
                  <div className="flex gap-2">
                    <Input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Type an email address"
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTyped(); } }} />
                    <Button type="button" variant="outline" onClick={addTyped} disabled={!extra.trim()}>Add</Button>
                  </div>
                  <PeopleSearch suggestions={unused} taken={people} onAdd={addPerson} />
                  <p className="text-xs text-muted-foreground">You ({ctx.organizer.email}) are the organiser and get the invitation too.</p>
                </div>
              </Field>
              <div className="flex justify-between gap-3 border-t pt-3">
                <Button variant="outline" onClick={() => setStep(1)}>Back</Button>
                <Button onClick={submit} disabled={pending || !people.length || !title.trim()}>
                  {pending ? "Sending invitations…" : "Book and send invitations"}
                </Button>
              </div>
            </>
          )}
        </div>
      </FormDialog>
    </>
  );
}

// ---------------------------------------------------------------------------
// Who is it with? (dashboard)
// ---------------------------------------------------------------------------

const TYPE_TONE: Record<MeetingEntity, "info" | "success" | "neutral" | "warning" | "outline"> = {
  Prospect: "neutral", Lead: "info", Contact: "success", User: "outline", Partner: "warning", Account: "success",
};

/**
 * Find anyone to invite: staff, partner and customer users, contacts and leads.
 * With nothing typed it offers the record's own suggestions (colleagues, and
 * contacts on the same account).
 */
function PeopleSearch({ suggestions, taken, onAdd }: { suggestions: MeetingPerson[]; taken: MeetingPerson[]; onAdd: (p: MeetingPerson) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<(MeetingPerson & { detail?: string })[] | null>(null);
  const [focus, setFocus] = useState(false);
  const [busy, start] = useTransition();
  useEffect(() => {
    if (q.trim().length < 2) { setFound(null); return; }
    const t = setTimeout(() => start(async () => setFound(await searchMeetingPeople(q))), 250);
    return () => clearTimeout(t);
  }, [q]);
  const isTaken = (e: string) => taken.some((p) => p.email.toLowerCase() === e.toLowerCase());
  const list = (found ?? suggestions.map((p) => ({ ...p, detail: p.kind === "INTERNAL" ? "Staff" : "Contact" }))).filter((p) => !isTaken(p.email)).slice(0, 12);
  return (
    <div className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
          placeholder="Search staff, partner or customer users, contacts and leads" className="pl-8" />
      </div>
      {focus && (list.length > 0 || busy || found) && (
        <div className="absolute z-10 mt-1 max-h-64 w-full divide-y overflow-y-auto rounded-md border bg-card shadow-lg">
          {busy && <div className="px-3 py-2 text-sm text-muted-foreground">Searching…</div>}
          {!busy && found && !list.length && <div className="px-3 py-2 text-sm text-muted-foreground">No one found. You can type their email address above.</div>}
          {list.map((p) => (
            <button key={p.email} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onAdd(p); setQ(""); }}
              className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-accent">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{p.email}</span>
              </span>
              {p.detail && <Badge tone={p.kind === "INTERNAL" ? "outline" : "neutral"}>{p.detail}</Badge>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function TargetPicker({ onPick }: { onPick: (t: MeetingTarget) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<MeetingTarget[] | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => {
    if (q.trim().length < 2) { setResults(null); return; }
    const t = setTimeout(() => start(async () => setResults(await searchMeetingTargets(q))), 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="space-y-3">
      <Field label="Who is it with?">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search anyone: prospects, leads, contacts, users, partners, accounts" className="pl-8" />
        </div>
      </Field>
      {busy && <p className="text-sm text-muted-foreground">Searching…</p>}
      {!busy && results && !results.length && <p className="text-sm text-muted-foreground">No one matches “{q.trim()}”.</p>}
      {results && results.length > 0 && (
        <div className="max-h-80 divide-y overflow-y-auto rounded-md border">
          {results.map((r) => (
            <button key={r.entityType + ":" + r.id} type="button" onClick={() => onPick(r)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-accent">
              <Badge tone={TYPE_TONE[r.entityType]}>{r.entityType}</Badge>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{r.name}</span>
                {r.detail && <span className="block truncate text-xs text-muted-foreground">{r.detail}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
      {!results && <p className="text-sm text-muted-foreground">Type at least two letters.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The record's meetings, with reschedule and cancel.
// ---------------------------------------------------------------------------

const TYPE_ICON = { ONLINE: Video, PHONE: Phone, IN_PERSON: MapPin } as const;

export function MeetingsList({ meetings, meId, timeZone }: { meetings: MeetingRow[]; meId: string | null; timeZone: string }) {
  void meId;
  const [moving, setMoving] = useState<MeetingRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const [mode, setMode] = useState<WhenMode>("slots");
  const [length, setLength] = useState(30);
  const fmt = (iso: string, tz: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz }).format(new Date(iso));

  function cancel(m: MeetingRow) {
    if (!window.confirm(`Cancel "${m.title}"? Every attendee gets a cancellation and it comes off their calendar.`)) return;
    start(async () => {
      setError(null);
      const r = await cancelMeeting(m.id);
      if (!r.ok) return setError(r.error);
      softReload();
    });
  }
  function reschedule() {
    if (!moving || !date || slot === null) return;
    start(async () => {
      setError(null);
      const r = await rescheduleMeeting({ id: moving.id, startAt: zoned(date, slot, moving.timeZone).toISOString(), durationMinutes: mode === "times" ? length : moving.durationMinutes });
      if (!r.ok) return setError(r.error);
      setMoving(null);
      softReload();
    });
  }

  if (!meetings.length) return <p className="text-sm text-muted-foreground">No meetings booked yet.</p>;
  const now = Date.now();
  return (
    <div className="space-y-3">
      {error && <Alert tone="danger">{error}</Alert>}
      {meetings.map((m) => {
        const Icon = TYPE_ICON[m.meetingType as keyof typeof TYPE_ICON] ?? Clock;
        const upcoming = m.status === "SCHEDULED" && new Date(m.startAt).getTime() + m.durationMinutes * 60_000 > now;
        return (
          <div key={m.id} className={cn("rounded-lg border p-3", m.status === "CANCELLED" && "opacity-60")}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-medium">{m.title}</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Icon className="h-3.5 w-3.5" /> {fmt(m.startAt, timeZone)} · {m.durationMinutes} min
                </div>
              </div>
              <Badge tone={m.status === "CANCELLED" ? "danger" : upcoming ? "success" : "neutral"}>
                {m.status === "CANCELLED" ? "Cancelled" : upcoming ? "Upcoming" : "Past"}
              </Badge>
            </div>
            {m.location && <div className="mt-1 truncate text-sm">{/^https?:\/\//.test(m.location) ? <a href={m.location} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{m.location}</a> : m.location}</div>}
            <div className="mt-1 text-xs text-muted-foreground">
              {m.attendees.filter((a) => a.kind !== "ORGANIZER").map((a) => `${a.name || a.email}${a.emailStatus === "FAILED" ? " (not sent)" : ""}`).join(", ")}
              {m.organizer ? ` · booked by ${m.organizer}` : ""}
            </div>
            {upcoming && (
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="outline" disabled={pending} onClick={() => { setMoving(m); setDate(null); setSlot(null); setError(null); setMode("slots"); setLength(m.durationMinutes); }}>Reschedule</Button>
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => cancel(m)}>Cancel</Button>
              </div>
            )}
          </div>
        );
      })}
      <FormDialog open={Boolean(moving)} onOpenChange={(o) => !o && setMoving(null)} title="Reschedule meeting" description={moving?.title} className="max-w-3xl">
        {moving && (
          <div className="space-y-4">
            {error && <Alert tone="danger">{error}</Alert>}
            <ModeSwitch mode={mode} onMode={(md) => { setMode(md); if (md === "slots") setSlot(null); }} />
            {mode === "slots"
              ? <DateTimePicker timeZone={moving.timeZone} busy={[]} date={date} slot={slot} minutes={moving.durationMinutes} onDate={(d) => { setDate(d); setSlot(null); }} onSlot={setSlot} />
              : <SetTimes timeZone={moving.timeZone} date={date} start={slot} minutes={length} onChange={(v) => { setDate(v.date); setSlot(v.start); setLength(v.minutes); }} />}
            <div className="flex items-center justify-between gap-3 border-t pt-3">
              <span className="text-sm text-muted-foreground">Times in {moving.timeZone.replace(/_/g, " ")}. Everyone gets the updated invitation.</span>
              <Button disabled={pending || !date || slot === null || zoned(date, slot, moving.timeZone).getTime() < Date.now()} onClick={reschedule}>{pending ? "Sending…" : "Move meeting"}</Button>
            </div>
          </div>
        )}
      </FormDialog>
    </div>
  );
}
