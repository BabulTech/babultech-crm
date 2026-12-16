"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import { AI_FEATURES, AI_MODELS } from "@/lib/ai-models";
import type { AiSettings } from "@/lib/ai-runtime";
import { saveAiSettings } from "@/server/ai-settings";

export function AiSettingsForm({ values }: { values: AiSettings }) {
  const router = useRouter();
  const [v, setV] = useState(values);
  const [limit, setLimit] = useState(values.monthlyLimitUsd === null ? "" : String(values.monthlyLimitUsd));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const row = (feature: keyof typeof AI_FEATURES, modelKey: "summaryModel" | "briefModel", onKey: "summaryEnabled" | "briefEnabled") => (
    <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
      <Field label={`${AI_FEATURES[feature]}: model`}>
        <Select value={v[modelKey]} onChange={(e) => setV({ ...v, [modelKey]: e.target.value })}>
          {AI_MODELS.map((m) => (
            <option key={m.id} value={m.id}>{m.label} · ${m.input} in / ${m.output} out per 1M tokens · {m.note}</option>
          ))}
        </Select>
      </Field>
      <label className="flex h-10 items-center gap-2 text-sm">
        <input type="checkbox" checked={v[onKey]} onChange={(e) => setV({ ...v, [onKey]: e.target.checked })} /> On
      </label>
    </div>
  );

  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      const n = limit.trim() === "" ? null : Number(limit);
      if (n !== null && (!Number.isFinite(n) || n < 0)) return setMsg({ ok: false, text: "Monthly limit: enter an amount of 0 or more, or leave it empty." });
      start(async () => {
        const r = await saveAiSettings({ summaryModel: v.summaryModel, briefModel: v.briefModel, summaryEnabled: v.summaryEnabled, briefEnabled: v.briefEnabled, monthlyLimitUsd: n });
        setMsg(r.ok ? { ok: true, text: "Saved. The next AI call uses these settings." } : { ok: false, text: r.error });
        if (r.ok) router.refresh();
      });
    }}>
      {msg && <Alert tone={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
      {row("summary", "summaryModel", "summaryEnabled")}
      {row("brief", "briefModel", "briefEnabled")}
      <Field label="Monthly spending limit (US dollars)" hint="Leave empty for no limit. When this month's estimated spend reaches it, the AI buttons stop until next month.">
        <Input type="number" min={0} step="0.01" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="No limit" className="w-48" />
      </Field>
      <div className="flex justify-end"><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save AI settings"}</Button></div>
    </form>
  );
}
