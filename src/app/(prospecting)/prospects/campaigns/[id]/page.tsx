import { notFound } from "next/navigation";
import { requireUser, can, PERMISSIONS } from "@/lib/authz";
import { PageHeader, Card, CardContent, CardHeader, CardTitle, StatTile, Button, Forbidden, Badge } from "@/components/ui";
import { formatNumber, formatDate, humanize } from "@/lib/utils";
import { CHANNEL_LABELS, type Channel } from "@/lib/prospect-outreach";
import { getProspectCampaign, listCampaignEntries, listMarketingCampaignOptions, listProspectWorkers } from "@/server/prospect-campaigns";
import { CampaignSettings, CampaignTeam } from "./campaign-panels";
import { LiveEntries } from "./live-entries";
import { campaignStatusOptions, filterFromParams } from "@/lib/campaign-filters";
import { getPicklistMap } from "@/server/picklists";
import { COLOR_DOT, COLOR_EDGE } from "@/lib/picklist-colors";
import { cn } from "@/lib/utils";

type Params = { status?: string; search?: string; page?: string; priority?: string; contact?: string; from?: string; to?: string };

export default async function ProspectCampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const me = await requireUser();
  if (!can(me, PERMISSIONS.PROSPECT_READ) && !can(me, PERMISSIONS.PROSPECT_WRITE)) return <Forbidden what="prospects" />;
  const canWrite = can(me, PERMISSIONS.PROSPECT_WRITE);
  const { id } = await params;
  const q = await searchParams;
  const filter = filterFromParams(q);
  const page = Math.max(0, Number(q.page ?? 0) || 0);
  const [campaign, entries, workers, next, marketingCampaigns, picklists] = await Promise.all([
    getProspectCampaign(id),
    listCampaignEntries(id, filter, page),
    canWrite ? listProspectWorkers() : Promise.resolve([]),
    listCampaignEntries(id, { status: "new" }, 0),
    canWrite ? listMarketingCampaignOptions() : Promise.resolve([]),
    getPicklistMap(),
  ]);
  // Settings order and colours; a status in use but since hidden still gets its tile.
  const options = campaignStatusOptions(picklists);
  const statuses = [...options, ...Object.keys(campaign?.stats.byStatus ?? {}).filter((s) => !options.some((o) => o.value === s)).map((s) => ({ value: s, label: s, color: null }))];
  if (!campaign) notFound();

  // Plain links: a client-side change of only the query string did not take
  // effect on the production build.
  const link = (changes: Record<string, string | null>) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]);
    for (const [k, v] of Object.entries(changes)) { if (v) p.set(k, v); else p.delete(k); }
    return `/prospects/campaigns/${id}?${p.toString()}`;
  };
  const by = campaign.stats.byStatus;
  const firstNew = next.rows[0];

  return (
    <>
      <PageHeader
        backTo="/prospects/campaigns"
        backLabel="Outreach campaigns"
        title={campaign.name}
        description={[
          campaign.defaultChannel ? `Channel: ${CHANNEL_LABELS[campaign.defaultChannel as Channel]}` : "Any channel",
          `Follow up after ${campaign.followupDays} working days`,
          campaign.owner && `Owner: ${campaign.owner.fullName}`,
        ].filter(Boolean).join(" · ")}
      >
        <Badge tone={campaign.status === "ACTIVE" ? "success" : "neutral"}>{humanize(campaign.status)}</Badge>
        {canWrite && firstNew && (
          <Button asChild><a href={`/prospects/${firstNew.prospectId}?campaign=${id}&status=new`}>Start calling: {firstNew.businessName}</a></Button>
        )}
        {canWrite && <Button asChild variant="outline"><a href={`/prospects?addTo=${id}`}>Add prospects</a></Button>}
      </PageHeader>

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9">
        <a href={link({ status: null, search: null, page: null })}><StatTile label="All" value={formatNumber(campaign.stats.total, 0)} tone={!q.status ? "info" : "neutral"} /></a>
        {statuses.map((s) => (
          <a key={s.value} href={link({ status: s.value, search: null, page: null })}
            className={cn("rounded-xl border-t-4 border-t-transparent", s.color && COLOR_EDGE[s.color])}>
            <StatTile label={s.label} value={formatNumber(by[s.value] ?? 0, 0)} tone={q.status === s.value ? "info" : "neutral"} />
          </a>
        ))}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="min-w-0 xl:col-span-2">
          <LiveEntries key={`${q.status ?? ""}`} campaignId={id} initial={entries} filter={filter} page={page} canWrite={canWrite} />
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>About</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              {campaign.description && <p className="whitespace-pre-wrap">{campaign.description}</p>}
              <p>
                <span className="text-muted-foreground">Marketing campaign: </span>
                {campaign.marketingCampaign
                  ? <a href={`/campaigns/${campaign.marketingCampaign.id}`} className="text-primary hover:underline">{campaign.marketingCampaign.name}</a>
                  : "None - qualified leads are not credited to a marketing campaign"}
              </p>
              <p className="text-muted-foreground">
                {campaign.startDate ? `From ${formatDate(campaign.startDate)}` : "No start date"}
                {campaign.endDate ? ` to ${formatDate(campaign.endDate)}` : ""}
              </p>
              {campaign.canManage && canWrite && (
                <CampaignSettings values={{
                  id, name: campaign.name, description: campaign.description, status: campaign.status, defaultChannel: campaign.defaultChannel,
                  followupDays: campaign.followupDays, startDate: campaign.startDate, endDate: campaign.endDate,
                  marketingCampaignId: campaign.marketingCampaignId,
                }} marketingCampaigns={marketingCampaigns} />
              )}
            </CardContent>
          </Card>
          <CampaignTeam campaignId={id} members={campaign.members} workers={workers} canManage={campaign.canManage && canWrite} />
        </div>
      </div>
    </>
  );
}
