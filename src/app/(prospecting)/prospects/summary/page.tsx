import Link from "next/link";
import { requireUser, can, PERMISSIONS } from "@/lib/authz";
import { PageHeader, Card, CardContent, CardHeader, CardTitle, StatTile, Select, Button, Forbidden, Input } from "@/components/ui";
import { formatDate, formatNumber } from "@/lib/utils";
import { LAST_CONTACT_OPTIONS, campaignStatusOptions } from "@/lib/campaign-filters";
import { getPicklistMap } from "@/server/picklists";
import { listProspectCampaigns } from "@/server/prospect-campaigns";
import { getLearningSummary } from "@/server/prospect-learning";
import { NotesView } from "@/components/conversation-notes";
import { AiSummaryPanel } from "@/components/ai-briefing";

// The AI summary can take up to a minute (the most Vercel allows on every plan).
export const maxDuration = 60;

type Params = { scope?: string; campaignId?: string; status?: string; industry?: string; priority?: string; contact?: string; from?: string; to?: string };

const KEY_LABELS: Record<string, string> = {
  decisionMaker: "Who decides", budget: "Budget", needs: "Needs", competitor: "Current system", avoid: "Avoid", other: "Other",
};

/**
 * What was discussed with prospects, what led to meetings and why prospects
 * were lost: for an agent to prepare before the next call. By default only the
 * prospects this user has worked.
 */
export default async function ProspectSummaryPage({ searchParams }: { searchParams: Promise<Params> }) {
  const me = await requireUser();
  if (!can(me, PERMISSIONS.PROSPECT_READ) && !can(me, PERMISSIONS.PROSPECT_WRITE)) return <Forbidden what="prospects" />;
  const q = await searchParams;
  const scope = q.scope === "all" ? "all" : "mine";
  const [s, campaigns, picklists] = await Promise.all([
    getLearningSummary({ ...q, scope }),
    listProspectCampaigns(),
    getPicklistMap(),
  ]);
  const statuses = campaignStatusOptions(picklists);
  const priorities = picklists.prospect_priority ?? [];
  const statusLabel = (v: string) => statuses.find((o) => o.value === v)?.label ?? v;
  const maxTopic = Math.max(1, ...s.topics.map((t) => t.prospects));
  const maxLost = Math.max(1, ...s.lostReasons.map((r) => r.count));
  const moods = s.sentiment.POSITIVE + s.sentiment.NEUTRAL + s.sentiment.NEGATIVE;

  return (
    <>
      <PageHeader backTo="/prospects" backLabel="Prospects" title="Outreach summary"
        description="What we discussed, what led to meetings and why prospects were lost, so the next call starts prepared." />

      <Card>
        <CardContent className="pt-6">
          <form className="flex flex-wrap items-end gap-3" method="get">
            <label className="space-y-1 text-sm"><span className="block text-muted-foreground">Prospects</span>
              <Select name="scope" defaultValue={scope} className="w-48">
                <option value="mine">Only ones I worked</option>
                <option value="all">Everyone&apos;s</option>
              </Select>
            </label>
            <label className="space-y-1 text-sm"><span className="block text-muted-foreground">Campaign</span>
              <Select name="campaignId" defaultValue={q.campaignId ?? ""} className="w-56">
                <option value="">All campaigns</option>
                {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </label>
            <label className="space-y-1 text-sm"><span className="block text-muted-foreground">Status</span>
              <Select name="status" defaultValue={q.status ?? ""} className="w-48">
                <option value="">All statuses</option>
                {statuses.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </label>
            <label className="space-y-1 text-sm"><span className="block text-muted-foreground">Type / industry</span>
              <Select name="industry" defaultValue={q.industry ?? ""} className="w-48">
                <option value="">All types</option>
                {q.industry && !s.industries.includes(q.industry) && <option value={q.industry}>{q.industry}</option>}
                {s.industries.map((i) => <option key={i} value={i}>{i}</option>)}
              </Select>
            </label>
            <label className="space-y-1 text-sm"><span className="block text-muted-foreground">Priority</span>
              <Select name="priority" defaultValue={q.priority ?? ""} className="w-40">
                <option value="">All priorities</option>
                {priorities.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                <option value="-">No priority</option>
              </Select>
            </label>
            <label className="space-y-1 text-sm"><span className="block text-muted-foreground">Last contact</span>
              <Select name="contact" defaultValue={q.contact ?? ""} className="w-44">
                <option value="">Any time</option>
                {LAST_CONTACT_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </label>
            <label className="space-y-1 text-sm"><span className="block text-muted-foreground">From (custom range)</span>
              <Input type="date" name="from" defaultValue={q.from ?? ""} className="w-40" />
            </label>
            <label className="space-y-1 text-sm"><span className="block text-muted-foreground">To</span>
              <Input type="date" name="to" defaultValue={q.to ?? ""} className="w-40" />
            </label>
            <Button type="submit">Get Summary</Button>
            <Button asChild variant="ghost"><Link href="/prospects/summary">Reset</Link></Button>
          </form>
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader><CardTitle>AI summary</CardTitle></CardHeader>
        <CardContent><AiSummaryPanel filter={{ ...q, scope }} /></CardContent>
      </Card>

      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Prospects" value={formatNumber(s.total, 0)} />
        <StatTile label="Positive conversations" value={moods ? `${Math.round((s.sentiment.POSITIVE / moods) * 100)}%` : "—"} />
        <StatTile label="Lost with a reason" value={formatNumber(s.lostReasons.reduce((t, r) => t + r.count, 0), 0)} />
        <StatTile label="Objections noted" value={formatNumber(s.objections.length, 0)} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>What came up, and what led to meetings</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {s.topics.length === 0 ? <p className="text-muted-foreground">No topics noted yet. Tick &ldquo;What we discussed&rdquo; when logging a call.</p> : s.topics.map((t) => (
              <div key={t.topic}>
                <div className="flex justify-between"><span className="font-medium">{t.topic}</span>
                  <span className="text-muted-foreground">{t.prospects} prospect{t.prospects === 1 ? "" : "s"} · {Math.round((t.reachedMeeting / t.prospects) * 100)}% reached a meeting</span></div>
                <div className="mt-1 h-2 rounded bg-muted"><div className="h-2 rounded bg-primary" style={{ width: `${(t.prospects / maxTopic) * 100}%` }} /></div>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Why we lost</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {s.lostReasons.length === 0 ? <p className="text-muted-foreground">No lost prospects with a reason here.</p> : s.lostReasons.map((r) => (
              <div key={r.reason}>
                <div className="flex justify-between"><span className="font-medium">{r.reason}</span><span className="text-muted-foreground">{r.count}</span></div>
                <div className="mt-1 h-2 rounded bg-muted"><div className="h-2 rounded bg-red-500" style={{ width: `${(r.count / maxLost) * 100}%` }} /></div>
              </div>
            ))}
            {s.lessons.length > 0 && (
              <div className="mt-4 space-y-2 border-t pt-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What we would do differently</p>
                {s.lessons.map((l, i) => (
                  <p key={i}>&ldquo;{l.text}&rdquo; <span className="text-xs text-muted-foreground">— <Link href={`/prospects/${l.prospectId}`} className="hover:underline">{l.businessName}</Link>{l.reason ? `, ${l.reason}` : ""}</span></p>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Objections to be ready for</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {s.objections.length === 0 ? <p className="text-muted-foreground">No objections noted yet.</p> : s.objections.map((o, i) => (
              <p key={i}>&ldquo;{o.text}&rdquo; <span className="text-xs text-muted-foreground">— <Link href={`/prospects/${o.prospectId}`} className="hover:underline">{o.businessName}</Link>, {formatDate(o.at)}</span></p>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader><CardTitle>Prospects {s.total > s.shown ? `(first ${s.shown} of ${formatNumber(s.total, 0)})` : ""}</CardTitle></CardHeader>
        <CardContent className="divide-y text-sm">
          {s.prospects.length === 0 ? <p className="text-muted-foreground">No prospects match. Try &ldquo;Everyone&apos;s&rdquo; or fewer filters.</p> : s.prospects.map((p) => {
            const keys = Object.entries(p.keyPoints ?? {}).filter(([, v]) => v);
            return (
              <div key={p.prospectId} className="py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link href={`/prospects/${p.prospectId}`} className="font-medium hover:underline">{p.businessName}</Link>
                  <span className="text-xs text-muted-foreground">{[p.industry, p.campaign, statusLabel(p.status), p.lastContactedAt && `last contact ${formatDate(p.lastContactedAt)}`].filter(Boolean).join(" · ")}</span>
                </div>
                {p.lostReason && <p className="mt-1 text-xs"><span className="font-semibold text-destructive">Lost:</span> {p.lostReason}{p.lostLesson ? ` — ${p.lostLesson}` : ""}</p>}
                {keys.length > 0 && (
                  <p className="mt-1 text-xs">{keys.map(([k, v]) => <span key={k} className="mr-3"><span className="font-semibold">{KEY_LABELS[k] ?? k}:</span> {String(v)}</span>)}</p>
                )}
                {p.notes.slice(0, 3).map((n, i) => (
                  <div key={i} className="mt-1">
                    {n.content && n.type !== "STATUS_CHANGED" && <p className="text-xs">{n.content}</p>}
                    <NotesView n={n} />
                    <p className="text-[11px] text-muted-foreground">{[n.actor, formatDate(n.occurredAt)].filter(Boolean).join(" · ")}</p>
                  </div>
                ))}
                {!keys.length && !p.notes.length && <p className="mt-1 text-xs text-muted-foreground">No notes yet.</p>}
              </div>
            );
          })}
        </CardContent>
      </Card>
    </>
  );
}
