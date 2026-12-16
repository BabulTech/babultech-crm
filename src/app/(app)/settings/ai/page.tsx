import { requireUser, can, PERMISSIONS } from "@/lib/authz";
import { PageHeader, Forbidden, Card, CardContent, CardHeader, CardTitle, CardDescription, StatTile, Table, THead, TBody, TR, TH, TD, Badge } from "@/components/ui";
import { formatDateTime, formatNumber } from "@/lib/utils";
import { AI_FEATURES, aiModel } from "@/lib/ai-models";
import { loadAiSettings } from "@/lib/ai-runtime";
import { getAiUsage } from "@/server/ai-settings";
import { AiSettingsForm } from "./ai-settings-form";

const usd = (n: number) => (n === 0 ? "$0.00" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
const modelName = (id: string) => aiModel(id)?.label ?? id;
const featureName = (f: string) => AI_FEATURES[f as keyof typeof AI_FEATURES] ?? f;
const monthName = (ym: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));

export default async function AiSettingsPage() {
  const me = await requireUser();
  if (!can(me, PERMISSIONS.ADMIN)) return <Forbidden what="AI settings" />;
  const [settings, usage] = await Promise.all([loadAiSettings(), getAiUsage()]);
  const u = usage!;
  const limit = settings.monthlyLimitUsd;
  const keySet = Boolean(process.env.ANTHROPIC_API_KEY);

  return (
    <>
      <PageHeader backTo="/settings" backLabel="Settings" title="AI"
        description="Which Claude model each AI feature uses, switching them on or off, a monthly limit, and what they cost." />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Models and limits</CardTitle>
            <CardDescription>
              {keySet ? "The Anthropic API key is set on the server." : "No Anthropic API key on the server: add ANTHROPIC_API_KEY in Vercel."} Costs are estimates from Anthropic&apos;s published prices; your Anthropic Console has the official bill.
            </CardDescription>
          </CardHeader>
          <CardContent><AiSettingsForm values={settings} /></CardContent>
        </Card>

        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2">
            <StatTile label="Estimated cost this month" value={usd(u.month.cost)} />
            <StatTile label="Of the monthly limit" value={limit === null ? "No limit" : `${limit > 0 ? Math.min(100, Math.round((u.month.cost / limit) * 100)) : 100}% of ${usd(limit)}`} />
            <StatTile label="AI calls this month" value={`${formatNumber(u.month.calls, 0)}${u.month.failed ? ` (${u.month.failed} failed)` : ""}`} />
            <StatTile label="Tokens this month" value={`${formatNumber(u.month.input, 0)} in · ${formatNumber(u.month.output, 0)} out`} />
          </div>
          <Card>
            <CardHeader><CardTitle>By person, this month</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-sm">
              {u.byUser.length === 0 ? <p className="text-muted-foreground">No AI calls yet this month.</p> : u.byUser.map((r) => (
                <p key={r.name} className="flex justify-between"><span>{r.name}</span><span className="text-muted-foreground">{r.calls} call{r.calls === 1 ? "" : "s"} · {usd(r.cost)}</span></p>
              ))}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader><CardTitle>By feature and model, this month</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {u.byFeature.length === 0 ? <p className="text-muted-foreground">No AI calls yet this month.</p> : (
              <>
                {u.byFeature.map((r) => <p key={r.feature} className="flex justify-between"><span>{featureName(r.feature)}</span><span className="text-muted-foreground">{r.calls} · {usd(r.cost)}</span></p>)}
                <div className="my-2 border-t" />
                {u.byModel.map((r) => <p key={r.model} className="flex justify-between"><span>{modelName(r.model)}</span><span className="text-muted-foreground">{r.calls} · {formatNumber(r.input, 0)} in / {formatNumber(r.output, 0)} out · {usd(r.cost)}</span></p>)}
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Last six months</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {u.byMonth.length === 0 ? <p className="text-muted-foreground">No AI calls yet.</p> : u.byMonth.map((r) => (
              <p key={r.month} className="flex justify-between"><span>{monthName(r.month)}</span><span className="text-muted-foreground">{r.calls} call{r.calls === 1 ? "" : "s"} · {usd(r.cost)}</span></p>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader><CardTitle>Recent AI calls</CardTitle></CardHeader>
        <CardContent className="p-0">
          {u.recent.length === 0 ? <p className="p-6 text-sm text-muted-foreground">No AI calls yet.</p> : (
            <Table>
              <THead><TR><TH>When</TH><TH>Who</TH><TH>Feature</TH><TH>Model</TH><TH>Tokens in / out</TH><TH>Cost</TH><TH>Time</TH><TH>Result</TH></TR></THead>
              <TBody>
                {u.recent.map((r, i) => (
                  <TR key={i}>
                    <TD className="whitespace-nowrap text-sm">{formatDateTime(r.at)}</TD>
                    <TD className="text-sm">{r.user ?? "—"}</TD>
                    <TD className="text-sm">{featureName(r.feature)}</TD>
                    <TD className="whitespace-nowrap text-sm">{modelName(r.model)}</TD>
                    <TD className="whitespace-nowrap text-sm tabular-nums">{formatNumber(r.input, 0)} / {formatNumber(r.output, 0)}</TD>
                    <TD className="text-sm tabular-nums">{usd(r.cost)}</TD>
                    <TD className="text-sm tabular-nums">{r.ms ? `${(r.ms / 1000).toFixed(1)} s` : "—"}</TD>
                    <TD className="text-sm">{r.success ? <Badge tone="success">OK</Badge> : <span title={r.error ?? undefined}><Badge tone="danger">Failed</Badge> <span className="text-xs text-muted-foreground">{r.error}</span></span>}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}
