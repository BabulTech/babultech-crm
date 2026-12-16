"use client";

import { Fragment, useState, useTransition } from "react";
import { Sparkles } from "lucide-react";
import { Alert, Button } from "@/components/ui";
import { FormDialog } from "@/components/form-dialog";
import { aiBriefProspect, aiLearningSummary } from "@/server/prospect-ai";
import type { LearningFilter } from "@/server/prospect-learning";

/** **bold** inside a line. */
function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>,
  );
}

/** The few Markdown shapes the briefing uses: headings, bullets, numbered lines, paragraphs. */
export function BriefingText({ text }: { text: string }) {
  return (
    <div className="space-y-1.5 text-sm leading-relaxed">
      {text.split("\n").map((raw, i) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={i} className="h-1" />;
        const h = line.match(/^#{1,6}\s+(.*)$/);
        if (h) return <h3 key={i} className="pt-2 text-base font-semibold">{inline(h[1])}</h3>;
        const b = line.match(/^(\s*)[-*]\s+(.*)$/);
        if (b) return <p key={i} className="flex gap-2" style={{ paddingLeft: `${Math.min(b[1].length, 8) * 6}px` }}><span className="text-muted-foreground">•</span><span>{inline(b[2])}</span></p>;
        const n = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
        if (n) return <p key={i} className="flex gap-2" style={{ paddingLeft: `${Math.min(n[1].length, 8) * 6}px` }}><span className="text-muted-foreground">{n[2]}.</span><span>{inline(n[3])}</span></p>;
        return <p key={i}>{inline(line)}</p>;
      })}
    </div>
  );
}

/** Get Summary with AI, on the Summary page, for its current filters. */
export function AiSummaryPanel({ filter }: { filter: LearningFilter }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={pending} onClick={() => start(async () => {
          setError(null);
          const r = await aiLearningSummary(filter);
          if (r.ok) setText(r.data.text); else setError(r.error);
        })}>
          <Sparkles className="h-4 w-4" /> {pending ? "Writing the summary… (up to a minute)" : text ? "Write it again" : "Get AI summary"}
        </Button>
        <span className="text-xs text-muted-foreground">Claude reads the notes, key points and lost reasons of the prospects listed below. Phone numbers and emails are not sent.</span>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {text && <div className="rounded-md border bg-muted/20 p-4"><BriefingText text={text} /></div>}
    </div>
  );
}

/** "Brief me" on a prospect page: this prospect's history and lessons from similar ones. */
export function BriefMeButton({ prospectId, businessName }: { prospectId: string; businessName: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = () => start(async () => {
    setError(null);
    const r = await aiBriefProspect(prospectId);
    if (r.ok) setText(r.data.text); else setError(r.error);
  });
  return (
    <>
      <Button variant="outline" onClick={() => { setOpen(true); if (!text) run(); }}>
        <Sparkles className="h-4 w-4" /> Brief me
      </Button>
      <FormDialog open={open} onOpenChange={setOpen} title="Brief me" description={`Before you contact ${businessName}`} className="max-w-3xl">
        <div className="max-h-[70vh] space-y-3 overflow-y-auto">
          {error && <Alert tone="danger">{error}</Alert>}
          {pending && <p className="text-sm text-muted-foreground">Reading the history and similar prospects… this can take up to a minute.</p>}
          {text && !pending && <BriefingText text={text} />}
          <div className="flex justify-end gap-2 border-t pt-3">
            <Button variant="ghost" disabled={pending} onClick={run}>Write it again</Button>
            <Button onClick={() => setOpen(false)}>Close</Button>
          </div>
        </div>
      </FormDialog>
    </>
  );
}
