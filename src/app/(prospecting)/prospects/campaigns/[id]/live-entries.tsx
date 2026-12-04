"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Search, X } from "lucide-react";
import { Button, Input, Select } from "@/components/ui";
import { formatNumber } from "@/lib/utils";
import { usePicklist } from "@/components/picklist";
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABELS } from "@/lib/prospect-outreach";
import { FILTER_KEYS, LAST_CONTACT_OPTIONS, PROSPECT_PRIORITIES, filterToParams, type CampaignListFilter } from "@/lib/campaign-filters";
import { listCampaignEntries } from "@/server/prospect-campaigns";
import { EntriesTable } from "./campaign-panels";

type Rows = Awaited<ReturnType<typeof listCampaignEntries>>;

/**
 * The campaign's prospects with search as you type (business name, phone,
 * email, contact person, region, tier, status, priority or assignee) and
 * filters for status, priority and last contact. The filters stay in the
 * address, so Back, refresh and the prospect page's Previous / Next all keep
 * to the same list.
 */
export function LiveEntries({ campaignId, initial, filter: initialFilter, page: initialPage, canWrite }: {
  campaignId: string;
  initial: Rows;
  filter: CampaignListFilter;
  page: number;
  canWrite: boolean;
}) {
  const [f, setF] = useState<CampaignListFilter>(initialFilter);
  const [page, setPage] = useState(initialPage);
  const [data, setData] = useState<Rows>(initial);
  const [loading, start] = useTransition();
  const first = useRef(true);
  const seq = useRef(0);
  const priorities = usePicklist("prospect_priority", { fallback: PROSPECT_PRIORITIES });

  const set = (changes: Partial<CampaignListFilter>) => { setF((old) => ({ ...old, ...changes })); setPage(0); };
  const key = JSON.stringify(f);

  // Server data after a refresh (a status changed in a row) replaces ours.
  useEffect(() => { setData(initial); }, [initial]);

  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const ticket = ++seq.current;
    const t = setTimeout(() => {
      start(async () => {
        const r = await listCampaignEntries(campaignId, f, page);
        if (ticket === seq.current) setData(r); // only the latest answer counts
      });
      const p = new URLSearchParams(window.location.search);
      for (const k of [...FILTER_KEYS, "page"]) p.delete(k);
      for (const [k, v] of filterToParams(f, { page: page ? String(page) : null })) p.set(k, v);
      const qs = p.toString();
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId, key, page]);

  const listQuery = filterToParams(f, { campaign: campaignId }).toString();
  const filtered = !!(f.search?.trim() || f.status || f.priority || f.contact);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={f.search ?? ""} onChange={(e) => set({ search: e.target.value })} autoFocus
            placeholder="Search name, phone, email, contact, region, tier, status, priority…" className="pl-8 pr-8" aria-label="Search prospects" />
          {f.search && (
            <button type="button" aria-label="Clear search" onClick={() => set({ search: "" })}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
          )}
        </div>
        <Select value={f.status ?? ""} onChange={(e) => set({ status: e.target.value })} className="w-48" aria-label="Status">
          <option value="">All statuses</option>
          {CAMPAIGN_STATUSES.map((s) => <option key={s} value={s}>{CAMPAIGN_STATUS_LABELS[s]}</option>)}
        </Select>
        <Select value={f.priority ?? ""} onChange={(e) => set({ priority: e.target.value })} className="w-40" aria-label="Priority">
          <option value="">All priorities</option>
          {priorities.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          <option value="-">No priority</option>
        </Select>
        <Select value={f.contact ?? ""} onChange={(e) => set({ contact: e.target.value })} className="w-48" aria-label="Last contact">
          <option value="">Last contact: any time</option>
          {LAST_CONTACT_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        {f.contact === "range" && (
          <span className="flex items-center gap-2 text-sm">
            <Input type="date" value={f.from ?? ""} max={f.to || undefined} onChange={(e) => set({ from: e.target.value })} className="h-9 w-40" aria-label="Last contact from" />
            to
            <Input type="date" value={f.to ?? ""} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} className="h-9 w-40" aria-label="Last contact to" />
          </span>
        )}
        <span className="text-sm text-muted-foreground" aria-live="polite">
          {loading ? "Searching…" : `${formatNumber(data.total, 0)} found`}
        </span>
        {filtered && (
          <Button variant="ghost" size="sm" onClick={() => set({ search: "", status: "", priority: "", contact: "", from: "", to: "" })}>Clear filters</Button>
        )}
      </div>
      <div className={loading ? "opacity-60 transition-opacity" : undefined}>
        <EntriesTable campaignId={campaignId} rows={data.rows} canWrite={canWrite} listQuery={listQuery} />
      </div>
      <div className="flex items-center justify-between border-t p-4 text-sm text-muted-foreground">
        <span>{data.total ? `${formatNumber(page * 50 + 1, 0)}–${formatNumber(Math.min(data.total, (page + 1) * 50), 0)} of ${formatNumber(data.total, 0)}` : filtered ? "Nothing matches." : "No prospects here."}</span>
        <span className="flex gap-2">
          {page > 0 && <Button variant="outline" size="sm" onClick={() => setPage(page - 1)}>Previous</Button>}
          {(page + 1) * 50 < data.total && <Button variant="outline" size="sm" onClick={() => setPage(page + 1)}>Next</Button>}
        </span>
      </div>
    </>
  );
}
