"use client";

import { useState } from "react";
import { Frown, Meh, Smile } from "lucide-react";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { FormDialog } from "@/components/form-dialog";
import { usePicklist } from "@/components/picklist";
import { cn } from "@/lib/utils";

export const TOPIC_FALLBACK = ["Pricing", "Features", "Demo", "Integration", "Competitor", "Timeline", "Budget", "Decision maker", "Support", "Contract / terms"] as const;
export const LOST_REASON_FALLBACK = ["Price", "Timing", "No real need", "Went with competitor", "Pitched too early", "Misread their requirements", "No response", "Not the decision maker", "Other"] as const;

export interface ConversationNotes {
  topics: string[];
  needs: string;
  objections: string;
  nextStep: string;
  sentiment: "" | "POSITIVE" | "NEUTRAL" | "NEGATIVE";
}
export const EMPTY_NOTES: ConversationNotes = { topics: [], needs: "", objections: "", nextStep: "", sentiment: "" };
export const hasNotes = (n: ConversationNotes) => n.topics.length > 0 || !!(n.needs.trim() || n.objections.trim() || n.nextStep.trim() || n.sentiment);

const MOODS = [
  ["POSITIVE", "Positive", Smile, "border-green-400 bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-200"],
  ["NEUTRAL", "Neutral", Meh, "border-gray-400 bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-100"],
  ["NEGATIVE", "Negative", Frown, "border-red-400 bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200"],
] as const;

/** What was discussed on a call, reply or meeting. */
export function ConversationNotesFields({ value, onChange }: { value: ConversationNotes; onChange: (v: ConversationNotes) => void }) {
  const topics = usePicklist("outreach_topic", { fallback: TOPIC_FALLBACK });
  const set = (p: Partial<ConversationNotes>) => onChange({ ...value, ...p });
  const toggle = (t: string) => set({ topics: value.topics.includes(t) ? value.topics.filter((x) => x !== t) : [...value.topics, t] });
  return (
    <div className="space-y-3 rounded-md border border-dashed bg-background p-3">
      <Field label="What we discussed">
        <div className="flex flex-wrap gap-1.5">
          {topics.map((t) => {
            const on = value.topics.includes(t.value);
            return (
              <button key={t.value} type="button" aria-pressed={on} onClick={() => toggle(t.value)}
                className={cn("rounded-full border px-3 py-1 text-xs font-medium transition-colors", on ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary hover:text-primary")}>
                {t.label}
              </button>
            );
          })}
        </div>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Their needs / pain points">
          <Textarea rows={2} value={value.needs} onChange={(e) => set({ needs: e.target.value })} maxLength={4000} placeholder="e.g. slow checkout at busy times, no stock alerts" />
        </Field>
        <Field label="Objections or concerns">
          <Textarea rows={2} value={value.objections} onChange={(e) => set({ objections: e.target.value })} maxLength={4000} placeholder="e.g. thinks it is too expensive, already uses another system" />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <Field label="Next step agreed">
          <Input value={value.nextStep} onChange={(e) => set({ nextStep: e.target.value })} maxLength={1000} placeholder="e.g. send pricing sheet, demo on Tuesday" />
        </Field>
        <Field label="Mood">
          <div className="flex gap-1.5">
            {MOODS.map(([v, label, Icon, tone]) => (
              <button key={v} type="button" aria-pressed={value.sentiment === v} onClick={() => set({ sentiment: value.sentiment === v ? "" : v })}
                className={cn("flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs", value.sentiment === v ? tone : "hover:bg-accent")}>
                <Icon className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>
        </Field>
      </div>
    </div>
  );
}

/** A logged touch's notes, for the History and the Summary page. */
export function NotesView({ n }: { n: { topics?: string[]; needs?: string | null; objections?: string | null; nextStep?: string | null; sentiment?: string | null; lostReason?: string | null; lesson?: string | null } }) {
  const mood = MOODS.find(([v]) => v === n.sentiment);
  if (!(n.topics?.length || n.needs || n.objections || n.nextStep || mood || n.lostReason || n.lesson)) return null;
  return (
    <div className="mt-1 space-y-1 rounded-md bg-muted/40 px-2.5 py-2 text-xs">
      {(n.topics?.length || mood) ? (
        <div className="flex flex-wrap items-center gap-1">
          {n.topics?.map((t) => <span key={t} className="rounded-full border bg-background px-2 py-0.5">{t}</span>)}
          {mood && <span className={cn("ml-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5", mood[3])}>{(() => { const I = mood[2]; return <I className="h-3 w-3" />; })()} {mood[1]}</span>}
        </div>
      ) : null}
      {n.lostReason && <p><span className="font-semibold text-destructive">Lost reason:</span> {n.lostReason}</p>}
      {n.lesson && <p><span className="font-semibold">Do differently:</span> {n.lesson}</p>}
      {n.needs && <p><span className="font-semibold">Needs:</span> {n.needs}</p>}
      {n.objections && <p><span className="font-semibold">Objections:</span> {n.objections}</p>}
      {n.nextStep && <p><span className="font-semibold">Next step:</span> {n.nextStep}</p>}
    </div>
  );
}

/**
 * Asks why, before a prospect is set to Lost or No fit. `onConfirm` gets the
 * reason and the lesson; closing the dialog cancels the change.
 */
export function LostReasonDialog({ open, statusLabel, businessName, onCancel, onConfirm, pending }: {
  open: boolean;
  statusLabel: string;
  businessName?: string;
  onCancel: () => void;
  onConfirm: (lost: { reason: string; lesson: string }) => void;
  pending?: boolean;
}) {
  const reasons = usePicklist("lost_reason", { fallback: LOST_REASON_FALLBACK });
  const [reason, setReason] = useState("");
  const [lesson, setLesson] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog open={open} onOpenChange={(o) => { if (!o) { setReason(""); setLesson(""); setError(null); onCancel(); } }}
      title={`Mark as ${statusLabel}`} description={businessName ? `${businessName}: why, so the team can learn from it.` : "Why, so the team can learn from it."}>
      <div className="space-y-3">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Reason" required>
          <Select value={reason} onChange={(e) => setReason(e.target.value)} autoFocus>
            <option value="">Choose…</option>
            {reasons.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>
        </Field>
        <Field label="What we would do differently" hint="One or two lines: e.g. we talked about price before we understood their needs.">
          <Textarea rows={3} value={lesson} onChange={(e) => setLesson(e.target.value)} maxLength={4000} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => { setReason(""); setLesson(""); setError(null); onCancel(); }}>Cancel</Button>
          <Button disabled={pending} onClick={() => {
            if (!reason) return setError("Choose a reason.");
            onConfirm({ reason, lesson });
            setReason(""); setLesson(""); setError(null);
          }}>{pending ? "Saving…" : `Mark as ${statusLabel}`}</Button>
        </div>
      </div>
    </FormDialog>
  );
}
