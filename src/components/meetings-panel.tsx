import Link from "next/link";
import { CalendarClock, MapPin, Phone, Video } from "lucide-react";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui";
import { requireUser, datePrefsFor } from "@/lib/authz";
import { listMeetingsFor, listMyUpcomingMeetings, type MeetingEntity } from "@/server/meetings";
import { BookMeetingButton, MeetingsList } from "./book-meeting";

/** The Meetings card on a prospect, lead or contact page. */
export async function MeetingsPanel({ entityType, entityId, hideEmpty }: { entityType: MeetingEntity; entityId: string; hideEmpty?: boolean }) {
  const [{ meetings, canBook, meId }, me] = await Promise.all([listMeetingsFor(entityType, entityId), requireUser()]);
  if ((!canBook || hideEmpty) && !meetings.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle>Meetings</CardTitle></CardHeader>
      <CardContent>
        <MeetingsList meetings={meetings} meId={meId} timeZone={datePrefsFor(me).timeZone ?? "Asia/Karachi"} />
      </CardContent>
    </Card>
  );
}

const HREF: Record<MeetingEntity, string> = { Prospect: "/prospects", Lead: "/leads", Contact: "/contacts", User: "/users", Partner: "/partners", Account: "/accounts" };
const ICON = { ONLINE: Video, PHONE: Phone, IN_PERSON: MapPin } as const;

/** The dashboard card: my next five meetings, and Book a Meeting. Staff only. */
export async function UpcomingMeetingsCard() {
  const me = await requireUser();
  if (me.userType !== "INTERNAL" || me.partnerId) return null;
  const meetings = await listMyUpcomingMeetings(5);
  const tz = datePrefsFor(me).timeZone ?? "Asia/Karachi";
  const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
  const today = dayKey(new Date());
  const tomorrow = dayKey(new Date(Date.now() + 86_400_000));
  const now = Date.now();

  return (
    <Card className="mb-6">
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarClock className="h-4 w-4 text-muted-foreground" /> My upcoming meetings
        </CardTitle>
        <BookMeetingButton />
      </CardHeader>
      <CardContent className={meetings.length ? "px-0 pb-0" : undefined}>
        {meetings.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing booked. Use Book a Meeting to set one up with a prospect, lead or contact.</p>
        ) : (
          <div className="divide-y border-t">
            {meetings.map((m) => {
              const start = new Date(m.startAt);
              const k = dayKey(start);
              const day = k === today ? "Today" : k === tomorrow ? "Tomorrow" : new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: tz }).format(start);
              const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).format(start);
              const live = start.getTime() <= now;
              const Icon = ICON[m.meetingType as keyof typeof ICON] ?? Video;
              const link = m.location && /^https?:\/\//.test(m.location) ? m.location : null;
              return (
                <div key={m.id} className="flex items-center gap-4 px-5 py-3">
                  <div className="w-20 shrink-0">
                    <div className={`text-xs font-semibold uppercase ${k === today ? "text-primary" : "text-muted-foreground"}`}>{day}</div>
                    <div className="text-sm font-medium tabular-nums">{time}</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 truncate text-sm font-medium">
                      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> <span className="truncate">{m.title}</span>
                      {live && <Badge tone="success">Now</Badge>}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      With <Link href={`${HREF[m.entityType]}/${m.entityId}`} className="text-primary hover:underline">{m.entityName ?? m.entityType}</Link>
                      {" · "}{m.entityType} · {m.durationMinutes} min
                    </div>
                  </div>
                  {link && (
                    <a href={link} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium text-primary hover:bg-accent">Join</a>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
