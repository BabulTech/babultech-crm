"use client";
import { softReload } from "@/components/soft-navigation";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Select, Table, THead, TBody, TR, TH, TD } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { ColoredBadge, ColoredSelect, useCampaignStatuses, usePriorities } from "@/components/colored-choice";
import { LostReasonDialog } from "@/components/conversation-notes";
import { removeCampaignEntry, setCampaignPriority, setCampaignStatus, setProspectCampaignMember, type CampaignEntryRow } from "@/server/prospect-campaigns";
import { CampaignForm, type CampaignValues, type MarketingCampaignOption } from "../campaign-form";

/** The campaign's prospects, with their status changeable in place. */
export function EntriesTable({ campaignId, rows, canWrite, listQuery }: { campaignId: string; rows: CampaignEntryRow[]; canWrite: boolean; /** campaign, status and search, for Previous / Next on the prospect page. */ listQuery?: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const priorities = usePriorities();
  const statuses = useCampaignStatuses();
  // Lost / No fit asks why first.
  const [lostAsk, setLostAsk] = useState<{ prospectId: string; businessName: string; status: string } | null>(null);
  const withCurrent = (list: typeof statuses, v: string | null) => (v && !list.some((o) => o.value === v) ? [{ value: v, label: v, color: null }, ...list] : list);
  const run = (action: () => Promise<{ ok: boolean; error?: string }>) => start(async () => {
    const r = await action();
    if (r.ok) softReload();
    else setError(r.error ?? "Could not save.");
  });
  if (!rows.length) {
    return <p className="p-6 text-sm text-muted-foreground">No prospects here. Use Add prospects to bring some in from the Prospects list.</p>;
  }
  return (
    <>
      {error && <div className="p-4"><Alert tone="danger">{error}</Alert></div>}
      <Table>
        <THead>
          <TR>
            <TH>Business</TH>
            <TH>Phone</TH>
            <TH>Status</TH>
            <TH>Priority</TH>
            <TH>Last contact</TH>
            {canWrite && <TH />}
          </TR>
        </THead>
        <TBody>
          {rows.map((e) => (
            <TR key={e.id}>
              <TD>
                <Link href={`/prospects/${e.prospectId}?${listQuery || `campaign=${campaignId}`}`} className="font-medium hover:underline">{e.businessName}</Link>
                <p className="text-xs text-muted-foreground">{[e.icpTier, e.region, e.assignedTo && `Assigned: ${e.assignedTo}`].filter(Boolean).join(" · ")}</p>
              </TD>
              <TD className="whitespace-nowrap text-sm">
                {e.phone ? <a href={`tel:${e.phone.replace(/[^\d+]/g, "")}`} className="hover:underline">{e.phone}</a> : "—"}
              </TD>
              <TD>
                {canWrite ? (
                  <ColoredSelect aria-label={`Status of ${e.businessName}`} value={e.status} disabled={pending} className="w-44"
                    options={withCurrent(statuses, e.status)} onChange={(v) => (["lost", "no_fit"].includes(v) ? setLostAsk({ prospectId: e.prospectId, businessName: e.businessName, status: v }) : run(() => setCampaignStatus(campaignId, e.prospectId, v)))} />
                ) : (
                  <ColoredBadge option={statuses.find((s) => s.value === e.status)} fallback={e.status} />
                )}
              </TD>
              <TD>
                {canWrite ? (
                  <ColoredSelect aria-label={`Priority of ${e.businessName}`} value={e.priority ?? ""} disabled={pending} className="w-32" empty="—"
                    options={withCurrent(priorities, e.priority)} onChange={(v) => run(() => setCampaignPriority(campaignId, e.prospectId, v || null))} />
                ) : <ColoredBadge option={priorities.find((p) => p.value === e.priority)} />}
              </TD>
              <TD className="whitespace-nowrap text-sm">
                {e.lastContactedAt ? formatDate(e.lastContactedAt) : <span className="text-muted-foreground">Never</span>}
                <span className="block text-xs text-muted-foreground tabular-nums">{e.touchCount} touch{e.touchCount === 1 ? "" : "es"}</span>
              </TD>
              {canWrite && (
                <TD>
                  <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={pending}
                    onClick={() => {
                      if (window.confirm(`Take ${e.businessName} out of this campaign? Its logged outreach stays on the prospect.`)) run(() => removeCampaignEntry(e.id));
                    }}>
                    Remove
                  </Button>
                </TD>
              )}
            </TR>
          ))}
        </TBody>
      </Table>
      <LostReasonDialog open={!!lostAsk} businessName={lostAsk?.businessName} pending={pending}
        statusLabel={statuses.find((s) => s.value === lostAsk?.status)?.label ?? "lost"}
        onCancel={() => setLostAsk(null)}
        onConfirm={(lost) => { const a = lostAsk!; setLostAsk(null); run(() => setCampaignStatus(campaignId, a.prospectId, a.status, null, lost)); }} />
    </>
  );
}

export function CampaignSettings({ values, marketingCampaigns }: { values: CampaignValues; marketingCampaigns: MarketingCampaignOption[] }) {
  const [open, setOpen] = useState(false);
  return open
    ? <CampaignForm values={values} onCancel={() => setOpen(false)} marketingCampaigns={marketingCampaigns} />
    : <Button variant="outline" size="sm" onClick={() => setOpen(true)}>Edit campaign</Button>;
}

const ROLE_HELP: Record<string, string> = {
  manager: "Manager: works it and changes its settings and team",
  member: "Member: works it",
  viewer: "Viewer: sees it only",
};

/** Who works the campaign. No team means everyone with Prospecting access can. */
export function CampaignTeam({ campaignId, members, workers, canManage }: {
  campaignId: string;
  members: { userId: string; role: string; user: { id: string; fullName: string } | null }[];
  workers: { id: string; fullName: string; jobTitle: string | null }[];
  canManage: boolean;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [who, setWho] = useState("");
  const [role, setRole] = useState<"manager" | "member" | "viewer">("member");
  const set = (userId: string, r: "manager" | "member" | "viewer" | null) => start(async () => {
    const result = await setProspectCampaignMember(campaignId, userId, r);
    if (result.ok) softReload();
    else setError(result.error);
  });
  const onTeam = new Set(members.map((m) => m.userId));
  return (
    <Card>
      <CardHeader><CardTitle>Team</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {error && <Alert tone="danger">{error}</Alert>}
        {members.length === 0 ? (
          <p className="text-muted-foreground">No team: everyone with Prospecting access can work this campaign. Add people to limit it to them.</p>
        ) : members.map((m) => (
          <div key={m.userId} className="flex items-center gap-2">
            <span className="flex-1">{m.user?.fullName ?? "Someone"}</span>
            {canManage ? (
              <>
                <Select aria-label={`Role of ${m.user?.fullName}`} value={m.role} className="h-8 w-32" disabled={pending}
                  onChange={(e) => set(m.userId, e.target.value as "manager" | "member" | "viewer")}>
                  <option value="manager">Manager</option>
                  <option value="member">Member</option>
                  <option value="viewer">Viewer</option>
                </Select>
                <Button variant="ghost" size="sm" disabled={pending} onClick={() => set(m.userId, null)}>Remove</Button>
              </>
            ) : <Badge tone="neutral">{m.role}</Badge>}
          </div>
        ))}
        {canManage && (
          <div className="space-y-2 border-t pt-3">
            <Select aria-label="Add to team" value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Add someone…</option>
              {workers.filter((w) => !onTeam.has(w.id)).map((w) => (
                <option key={w.id} value={w.id}>{w.fullName}{w.jobTitle ? ` · ${w.jobTitle}` : ""}</option>
              ))}
            </Select>
            <Select aria-label="Their role" value={role} onChange={(e) => setRole(e.target.value as "manager" | "member" | "viewer")}>
              {(["manager", "member", "viewer"] as const).map((r) => <option key={r} value={r}>{ROLE_HELP[r]}</option>)}
            </Select>
            <Button size="sm" disabled={pending || !who} onClick={() => set(who, role)}>Add to team</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
