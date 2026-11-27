import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui";
import { requireUser, datePrefsFor } from "@/lib/authz";
import { listMeetingsFor, type MeetingEntity } from "@/server/meetings";
import { MeetingsList } from "./book-meeting";

/** The Meetings card on a prospect, lead or contact page. */
export async function MeetingsPanel({ entityType, entityId }: { entityType: MeetingEntity; entityId: string }) {
  const [{ meetings, canBook, meId }, me] = await Promise.all([listMeetingsFor(entityType, entityId), requireUser()]);
  if (!canBook && !meetings.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle>Meetings</CardTitle></CardHeader>
      <CardContent>
        <MeetingsList meetings={meetings} meId={meId} timeZone={datePrefsFor(me).timeZone ?? "Asia/Karachi"} />
      </CardContent>
    </Card>
  );
}
