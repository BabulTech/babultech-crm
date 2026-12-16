import { BookMeetingButton } from "@/components/book-meeting";
import { MeetingsPanel } from "@/components/meetings-panel";
import { TimeSpentSection } from "@/components/time-spent-section";
import { FavoriteControl } from "@/components/favorite-control";
import { RecordEmail } from "@/components/record-email";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser, can, PERMISSIONS } from "@/lib/authz";
import { Button, PageHeader, Card, CardContent, CardHeader, CardTitle, DetailRow, Badge, Forbidden, Alert } from "@/components/ui";
import { formatDate, formatDateTime, humanize } from "@/lib/utils";
import { LAST_CONTACT_LABELS, campaignStatusOptions, filterFromParams, filterToParams } from "@/lib/campaign-filters";
import { PROSPECT_STATUS_LABELS } from "@/lib/prospects";
import { getProspect, listDatasets, nextProspectAfter, prevProspectBefore } from "@/server/prospects";
import { getPicklistMap } from "@/server/picklists";
import { ContactPoints, PeoplePanel, ProspectEditor, TagEditor } from "./prospect-panels";
import { OutreachHistory, OutreachPanel, ProspectTasks } from "./outreach-panel";
import { QualifyButton } from "./qualify-button";
import { KeyPointsCard } from "./key-points";
import { BriefMeButton } from "@/components/ai-briefing";

// Brief me can take up to a minute (the most Vercel allows on every plan).
export const maxDuration = 60;
import { Sparkles } from "lucide-react";
import { getCampaignNeighbors, getProspectOutreach, listProspectCampaigns, listProspectWorkers } from "@/server/prospect-campaigns";

export default async function ProspectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await requireUser();
  if (!can(me, PERMISSIONS.PROSPECT_READ) && !can(me, PERMISSIONS.PROSPECT_WRITE)) return <Forbidden what="prospects" />;
  const canWrite = can(me, PERMISSIONS.PROSPECT_WRITE);
  const isPartner = Boolean(me.partnerId);
  const { id } = await params;
  const sp = await searchParams;
  const wanted = sp.campaign;
  const filter = filterFromParams(sp);
  const { status: listStatus, search: listSearch } = filter;
  const [p, datasets, outreach, campaigns] = await Promise.all([
    getProspect(id),
    canWrite ? listDatasets() : Promise.resolve([]),
    getProspectOutreach(id),
    canWrite ? listProspectCampaigns() : Promise.resolve([]),
  ]);
  if (!p) notFound();
  // The campaign being worked: the one in the address, else its only one.
  const campaignId = outreach.entries.find((e) => e.campaignId === wanted)?.campaignId ?? outreach.entries[0]?.campaignId ?? null;
  // Previous / Next: through the campaign list this was opened from (same
  // status and search, A–Z); opened from anywhere else, all active prospects A–Z.
  const fromList = Boolean(wanted && campaignId === wanted);
  const listQuery = filterToParams(filter, { campaign: campaignId }).toString();
  const nav = fromList
    ? await getCampaignNeighbors(campaignId!, filter, id)
    : { position: null, total: 0, ...Object.fromEntries(await Promise.all([
        prevProspectBefore(p.businessName ?? "", id).then((v) => ["prev", v]),
        nextProspectAfter(p.businessName ?? "", id).then((v) => ["next", v]),
      ])) } as { position: number | null; total: number; prev: string | null; next: string | null };
  const hrefFor = (pid: string | null) => (pid ? `/prospects/${pid}${fromList ? `?${listQuery}` : ""}` : null);
  const prevHref = hrefFor(nav.prev);
  const nextHref = hrefFor(nav.next);
  const picklists = fromList ? await getPicklistMap() : {};
  const listLabel = [
    listStatus ? campaignStatusOptions(picklists).find((s) => s.value === listStatus)?.label ?? listStatus : "All",
    filter.priority && (filter.priority === "-" ? "No priority" : picklists.prospect_priority?.find((o) => o.value === filter.priority)?.label ?? humanize(filter.priority)),
    filter.contact && (filter.contact === "range"
      ? `Contacted ${filter.from ? formatDate(filter.from) : "…"} to ${filter.to ? formatDate(filter.to) : "…"}`
      : filter.contact === "never" ? "Never contacted" : `Contacted ${LAST_CONTACT_LABELS[filter.contact]?.toLowerCase() ?? filter.contact}`),
  ].filter(Boolean).join(" · ");
  const canQualify = can(me, PERMISSIONS.PROSPECT_QUALIFY) && p.status === "ACTIVE";
  // A partner's prospect becomes their own lead, so they choose no sales owner.
  const owners = canQualify && !isPartner ? await listProspectWorkers() : [];

  const custom = Object.entries((p.customFields ?? {}) as Record<string, string>).filter(([, v]) => v);
  const website = p.website ? (/^https?:\/\//.test(p.website) ? p.website : `https://${p.website}`) : null;

  return (
    <>
      <PageHeader
        backTo="/prospects"
        backLabel="Prospects"
        title={p.businessName}
        description={[p.industry, p.dataset?.name].filter(Boolean).join(" · ") || undefined}
      >
        {fromList && (
          <Link href={`/prospects/campaigns/${campaignId}?${filterToParams(filter).toString()}`}
            className="self-center text-sm text-muted-foreground hover:text-foreground hover:underline">
            {nav.position ? `${nav.position} of ${nav.total}` : `${nav.total} in list`} · {listLabel}{listSearch ? ` · “${listSearch}”` : ""}
          </Link>
        )}
        {prevHref && <Button asChild variant="outline"><Link href={prevHref} prefetch>◀ Previous Prospect</Link></Button>}
        {nextHref && <Button asChild><Link href={nextHref} prefetch>Next Prospect ▶</Link></Button>}
        <BriefMeButton prospectId={p.id} businessName={p.businessName} />
        <Button asChild variant="outline"><Link href={`/prospects/summary${p.industry ? `?industry=${encodeURIComponent(p.industry)}` : ""}`}><Sparkles className="h-4 w-4" /> Summary</Link></Button>
        {!isPartner && <BookMeetingButton entityType="Prospect" entityId={p.id} />}
        {!isPartner && <FavoriteControl entityType="Prospect" entityId={p.id} label={p.businessName} />}
        <Badge tone={p.status === "QUALIFIED" ? "success" : p.status === "ARCHIVED" ? "neutral" : "info"}>{PROSPECT_STATUS_LABELS[p.status] ?? p.status}</Badge>
      </PageHeader>

      {p.status === "QUALIFIED" && p.qualifiedLead && (
        <Alert tone="success">
          Qualified {p.qualifiedAt ? formatDateTime(p.qualifiedAt) : ""} and handed to sales as{" "}
          <Link href={`${isPartner ? "/portal/leads" : "/leads"}/${p.qualifiedLead.id}`} className="font-medium underline">{p.qualifiedLead.leadNumber}</Link>.
        </Alert>
      )}

      {/* Keyed by prospect, so Next Prospect starts with a clean form. */}
      <div key={p.id} className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <KeyPointsCard prospectId={p.id} value={(p.keyPoints ?? {}) as Record<string, string>} updatedAt={p.keyPointsUpdatedAt ?? null}
            updatedBy={((Array.isArray(p.keyPointsBy) ? p.keyPointsBy[0] : p.keyPointsBy) as { fullName?: string } | null)?.fullName ?? null} canWrite={canWrite} />
          <OutreachPanel
            prospectId={p.id}
            entries={outreach.entries as never}
            campaignId={campaignId}
            people={(p.people as unknown as { id: string; name: string; role: string | null; isPrimary: boolean }[])}
            campaigns={campaigns.filter((c) => c.status !== "COMPLETED").map((c) => ({ id: c.id, name: c.name }))}
            nextHref={nextHref}
            canWrite={canWrite}
          />
          <ContactPoints prospectId={p.id} phones={p.phones} emails={p.emails} canWrite={canWrite} />
          <PeoplePanel prospectId={p.id} people={p.people as never} canWrite={canWrite} />
          <Card>
            <CardHeader><CardTitle>Business</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <DetailRow label="Website">{website ? <a href={website} target="_blank" rel="noopener noreferrer" className="break-all text-primary hover:underline">{p.website}</a> : "—"}</DetailRow>
              <DetailRow label="Industry">{p.industry ?? "—"}</DetailRow>
              <DetailRow label="Address">{[p.street, p.city, p.region, p.country].filter(Boolean).join(", ") || "—"}</DetailRow>
              <DetailRow label="ICP tier">{p.icpTier ?? "—"}</DetailRow>
              <DetailRow label="Google">
                {p.googleRating != null ? `${Number(p.googleRating).toFixed(1)} ★${p.googleReviewCount != null ? ` from ${p.googleReviewCount} reviews` : ""}` : "—"}
                {p.googleMapsUrl && <> · <a href={p.googleMapsUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Open listing</a></>}
              </DetailRow>
              <DetailRow label="Dataset">{p.dataset?.name ?? "—"}</DetailRow>
              <DetailRow label="Source">{p.source ?? "—"}</DetailRow>
              <DetailRow label="Added">{formatDateTime(p.createdAt)}</DetailRow>
            </CardContent>
          </Card>
          {custom.length > 0 && (
            <Card>
              <CardHeader><CardTitle>More from the source sheet</CardTitle></CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2 text-sm">
                {custom.map(([k, v]) => (
                  <DetailRow key={k} label={k}>
                    {/^https?:\/\//.test(v) ? <a href={v} target="_blank" rel="noopener noreferrer" className="break-all text-primary hover:underline">{v}</a> : <span className="whitespace-pre-wrap">{v}</span>}
                  </DetailRow>
                ))}
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <OutreachHistory prospectId={p.id} campaignId={campaignId} activities={outreach.activities} canWrite={canWrite} />
          {canQualify && (
            <QualifyButton
              prospectId={p.id}
              campaignId={campaignId}
              people={(p.people as unknown as { id: string; name: string; role: string | null; isPrimary: boolean }[])}
              owners={owners}
              canOpenLeads={isPartner || can(me, PERMISSIONS.LEAD_READ)}
              leadsPath={isPartner ? "/portal/leads" : "/leads"}
            />
          )}
          <RecordEmail entityType="Prospect" entityId={p.id} />
          {!isPartner && <MeetingsPanel entityType="Prospect" entityId={p.id} />}
          <ProspectTasks prospectId={p.id} prospectName={p.businessName} campaignId={campaignId} tasks={outreach.tasks as never} canWrite={canWrite} />
          <TagEditor prospectId={p.id} tags={p.tags ?? []} canWrite={canWrite} />
          {canWrite && <ProspectEditor prospect={p as never} datasets={datasets.map((d) => ({ id: d.id, name: d.name }))} />}
        </div>
      </div>
      {!isPartner && <div className="mt-6"><TimeSpentSection type="Prospect" id={p.id} label={p.businessName} /></div>}
    </>
  );
}
