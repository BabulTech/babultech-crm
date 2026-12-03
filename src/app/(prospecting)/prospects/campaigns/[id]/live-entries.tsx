"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Search, X } from "lucide-react";
import { Button, Input, Select } from "@/components/ui";
import { formatNumber } from "@/lib/utils";
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABELS } from "@/lib/prospect-outreach";
import { listCampaignEntries } from "@/server/prospect-campaigns";
import { EntriesTable } from "./campaign-panels";

type Rows = Awaited<ReturnType<typeof listCampaignEntries>>;

/**
 * The campaign's prospects with search as you type: business name, phone,
 * email, contact person, region, tier, status or assignee. The status and
 * search stay in the address, so Back, refresh and the prospect page's
 * Previous / Next all keep to the same list.
 */
export function LiveEntries({ campaignId, initial, status: initialStatus, search: initialSearch, page: initialPage, canWrite }: {
  campaignId: string;
  initial: Rows;
  status: string;
  search: string;
  page: number;
  canWrite: boolean;
}) {
  const [search, setSearch] = useState(initialSearch);
  const [status, setStatus] = useState(initialStatus);
  const [page, setPage] = useState(initialPage);
  const [data, setData] = useState<Rows>(initial);
  const [loading, start] = useTransition();
  const first = useRef(true);
  const seq = useRef(0);

  // Server data after a refresh (a status changed in a row) replaces ours.
  useEffect(() => { setData(initial); }, [initial]);

  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const ticket = ++seq.current;
    const t = setTimeout(() => {
      start(async () => {
        const r = await listCampaignEntries(campaignId, { status: status || undefined, search: search.trim() || undefined }, page);
        if (ticket === seq.current) setData(r); // only the latest answer counts
      });
      const p = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries({ status, search: search.trim(), page: page ? String(page) : "" })) { if (v) p.set(k, v); else p.delete(k); }
      const qs = p.toString();
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
    }, 250);
    return () => clearTimeout(t);
  }, [campaignId, status, search, page]);

  const listQuery = new URLSearchParams(Object.entries({ campaign: campaignId, status, search: search.trim() }).filter(([, v]) => v)).toString();

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} autoFocus
            placeholder="Search name, phone, email, contact, region, tier, status…" className="pl-8 pr-8" aria-label="Search prospects" />
          {search && (
            <button type="button" aria-label="Clear search" onClick={() => { setSearch(""); setPage(0); }}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
          )}
        </div>
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} className="w-56" aria-label="Status">
          <option value="">All statuses</option>
          {CAMPAIGN_STATUSES.map((s) => <option key={s} value={s}>{CAMPAIGN_STATUS_LABELS[s]}</option>)}
        </Select>
        <span className="text-sm text-muted-foreground" aria-live="polite">
          {loading ? "Searching…" : `${formatNumber(data.total, 0)} found`}
        </span>
      </div>
      <div className={loading ? "opacity-60 transition-opacity" : undefined}>
        <EntriesTable campaignId={campaignId} rows={data.rows} canWrite={canWrite} listQuery={listQuery} />
      </div>
      <div className="flex items-center justify-between border-t p-4 text-sm text-muted-foreground">
        <span>{data.total ? `${formatNumber(page * 50 + 1, 0)}–${formatNumber(Math.min(data.total, (page + 1) * 50), 0)} of ${formatNumber(data.total, 0)}` : search || status ? "Nothing matches." : "No prospects here."}</span>
        <span className="flex gap-2">
          {page > 0 && <Button variant="outline" size="sm" onClick={() => setPage(page - 1)}>Previous</Button>}
          {(page + 1) * 50 < data.total && <Button variant="outline" size="sm" onClick={() => setPage(page + 1)}>Next</Button>}
        </span>
      </div>
    </>
  );
}
