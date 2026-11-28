"use client";

import { formatDate } from "@/lib/utils";

/** A task's due date, with its time when it has one ("28 Nov, 3:00 pm"). */
export function TaskWhen({ dueDate, dueAt }: { dueDate: string; dueAt?: string | null }) {
  if (!dueAt) return <>{formatDate(dueDate)}</>;
  const d = new Date(dueAt);
  return (
    <>
      {formatDate(dueDate)}, {new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(d)}
    </>
  );
}
