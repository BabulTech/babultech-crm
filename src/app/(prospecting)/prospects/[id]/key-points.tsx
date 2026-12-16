"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Pin } from "lucide-react";
import { Alert, Button, Card, CardContent, CardHeader, CardTitle, Field, Input, Textarea } from "@/components/ui";
import { formatDateTime } from "@/lib/utils";
import { saveKeyPoints, type KeyPoints } from "@/server/prospect-learning";

const FIELDS: { key: keyof KeyPoints; label: string; placeholder: string; long?: boolean }[] = [
  { key: "decisionMaker", label: "Who decides", placeholder: "e.g. the owner, Ahmed; the manager only recommends" },
  { key: "budget", label: "Budget", placeholder: "e.g. around $100 a month; wants to pay yearly" },
  { key: "needs", label: "What they need", placeholder: "e.g. faster checkout, stock alerts, works offline", long: true },
  { key: "competitor", label: "Current system / competitor", placeholder: "e.g. uses Square, contract ends March" },
  { key: "avoid", label: "Be careful / avoid", placeholder: "e.g. do not open with price; dislikes long calls", long: true },
  { key: "other", label: "Anything else", placeholder: "", long: true },
];

/** The lasting facts about a prospect, pinned at the top so anyone calling sees them first. */
export function KeyPointsCard({ prospectId, value, updatedAt, updatedBy, canWrite }: {
  prospectId: string;
  value: Partial<KeyPoints>;
  updatedAt: string | null;
  updatedBy: string | null;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Partial<KeyPoints>>(value);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const filled = FIELDS.filter((f) => value[f.key]?.trim());

  return (
    <Card className="border-amber-300 bg-amber-50/40 dark:border-amber-800 dark:bg-amber-950/20">
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2"><Pin className="h-4 w-4 text-amber-600" /> Key points</CardTitle>
        {canWrite && !editing && (
          <Button size="sm" variant="outline" onClick={() => { setForm(value); setEditing(true); setError(null); }}>
            <Pencil className="h-3.5 w-3.5" /> {filled.length ? "Edit" : "Add key points"}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {error && <Alert tone="danger">{error}</Alert>}
        {editing ? (
          <form className="space-y-3" onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await saveKeyPoints(prospectId, form);
              if (!r.ok) return setError(r.error);
              setEditing(false);
              router.refresh();
            });
          }}>
            <div className="grid gap-3 sm:grid-cols-2">
              {FIELDS.map((f) => (
                <Field key={f.key} label={f.label}>
                  {f.long
                    ? <Textarea rows={2} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} placeholder={f.placeholder} />
                    : <Input value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} placeholder={f.placeholder} />}
                </Field>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
              <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save key points"}</Button>
            </div>
          </form>
        ) : filled.length ? (
          <>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {filled.map((f) => (
                <div key={f.key}>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{f.label}</dt>
                  <dd className="whitespace-pre-wrap">{value[f.key]}</dd>
                </div>
              ))}
            </dl>
            {updatedAt && <p className="text-xs text-muted-foreground">Updated {formatDateTime(updatedAt)}{updatedBy ? ` by ${updatedBy}` : ""}</p>}
          </>
        ) : (
          <p className="text-muted-foreground">Nothing pinned yet. Note who decides, their budget, what they need and what to avoid, so the next call starts informed.</p>
        )}
      </CardContent>
    </Card>
  );
}
