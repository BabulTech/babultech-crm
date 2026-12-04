"use client";

import { Select } from "@/components/ui";
import { usePicklist } from "@/components/picklist";
import { cn, humanize } from "@/lib/utils";
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABELS } from "@/lib/prospect-outreach";
import { PROSPECT_PRIORITIES } from "@/lib/campaign-filters";
import {
  COLOR_DOT, COLOR_OPTION_BG, COLOR_TINT, DEFAULT_PRIORITY_COLORS, DEFAULT_STATUS_COLORS, isColor, type PicklistColor,
} from "@/lib/picklist-colors";

export interface ColoredOption { value: string; label: string; color: PicklistColor | null }

function withColors(options: { value: string; label: string; color?: string | null }[], defaults: Record<string, PicklistColor>): ColoredOption[] {
  return options.map((o) => ({ value: o.value, label: o.label, color: isColor(o.color) ? o.color : defaults[o.value] ?? null }));
}

/** Campaign statuses from Settings, in their order and colours. `current` is always offered. */
export function useCampaignStatuses(current?: string | null): ColoredOption[] {
  const list = usePicklist("prospect_campaign_status", { fallback: CAMPAIGN_STATUSES, current });
  // Before Settings has loaded, the built-in codes get their proper names.
  const named = list.map((o) => {
    const builtIn = CAMPAIGN_STATUS_LABELS[o.value as keyof typeof CAMPAIGN_STATUS_LABELS];
    return builtIn && (o.label === o.value || o.label === humanize(o.value)) ? { ...o, label: builtIn } : o;
  });
  return withColors(named, DEFAULT_STATUS_COLORS);
}

/** Priorities from Settings, in their order and colours. */
export function usePriorities(current?: string | null): ColoredOption[] {
  return withColors(usePicklist("prospect_priority", { fallback: PROSPECT_PRIORITIES, current }), DEFAULT_PRIORITY_COLORS);
}

/**
 * A native dropdown tinted in the chosen option's colour, with a dot. Native,
 * so it works with the keyboard, screen readers and phones; Chrome and Edge
 * also colour the options when it is open.
 */
export function ColoredSelect({ options, value, onChange, empty, className, ...rest }: {
  options: ColoredOption[];
  value: string;
  onChange: (v: string) => void;
  /** Label for the empty choice; leave out to offer none. */
  empty?: string;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const chosen = options.find((o) => o.value === value);
  const color = chosen?.color ?? null;
  return (
    <span className={cn("relative inline-flex", className)}>
      {color && <span aria-hidden className={cn("pointer-events-none absolute left-2.5 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full", COLOR_DOT[color])} />}
      <Select {...rest} value={value} onChange={(e) => onChange(e.target.value)}
        className={cn("h-8 w-full font-medium", color && cn("pl-6", COLOR_TINT[color]))}>
        {empty !== undefined && <option value="" style={{ backgroundColor: "#FFFFFF", color: "#111827" }}>{empty}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value} style={o.color ? { backgroundColor: COLOR_OPTION_BG[o.color], color: "#111827" } : { backgroundColor: "#FFFFFF", color: "#111827" }}>
            {o.label}
          </option>
        ))}
      </Select>
    </span>
  );
}

/** A coloured, read-only label. */
export function ColoredBadge({ option, fallback = "—" }: { option: ColoredOption | undefined | null; fallback?: string }) {
  if (!option) return <span className="text-sm text-muted-foreground">{fallback}</span>;
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium", option.color ? COLOR_TINT[option.color] : "bg-secondary")}>
      {option.color && <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", COLOR_DOT[option.color])} />}
      {option.label}
    </span>
  );
}

