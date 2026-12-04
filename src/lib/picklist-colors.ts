/**
 * The preset colours a dropdown value can have (Settings → Dropdown lists).
 * Presets rather than any colour, so text stays readable in light and dark.
 * Class names are written out in full so Tailwind keeps them.
 */
export const PICKLIST_COLORS = ["gray", "blue", "sky", "teal", "green", "lime", "amber", "orange", "red", "pink", "purple", "indigo"] as const;
export type PicklistColor = (typeof PICKLIST_COLORS)[number];

export const COLOR_LABELS: Record<PicklistColor, string> = {
  gray: "Grey", blue: "Blue", sky: "Sky", teal: "Teal", green: "Green", lime: "Lime",
  amber: "Amber", orange: "Orange", red: "Red", pink: "Pink", purple: "Purple", indigo: "Indigo",
};

/** A small dot. */
export const COLOR_DOT: Record<PicklistColor, string> = {
  gray: "bg-gray-400", blue: "bg-blue-500", sky: "bg-sky-500", teal: "bg-teal-500", green: "bg-green-600", lime: "bg-lime-500",
  amber: "bg-amber-500", orange: "bg-orange-500", red: "bg-red-600", pink: "bg-pink-500", purple: "bg-purple-500", indigo: "bg-indigo-500",
};

/** A tinted control or badge: background, border and text. */
export const COLOR_TINT: Record<PicklistColor, string> = {
  gray: "bg-gray-100 border-gray-300 text-gray-800 dark:bg-gray-800 dark:border-gray-600 dark:text-gray-100",
  blue: "bg-blue-50 border-blue-300 text-blue-800 dark:bg-blue-950 dark:border-blue-700 dark:text-blue-200",
  sky: "bg-sky-50 border-sky-300 text-sky-800 dark:bg-sky-950 dark:border-sky-700 dark:text-sky-200",
  teal: "bg-teal-50 border-teal-300 text-teal-800 dark:bg-teal-950 dark:border-teal-700 dark:text-teal-200",
  green: "bg-green-50 border-green-300 text-green-800 dark:bg-green-950 dark:border-green-700 dark:text-green-200",
  lime: "bg-lime-50 border-lime-300 text-lime-800 dark:bg-lime-950 dark:border-lime-700 dark:text-lime-200",
  amber: "bg-amber-50 border-amber-300 text-amber-800 dark:bg-amber-950 dark:border-amber-700 dark:text-amber-200",
  orange: "bg-orange-50 border-orange-300 text-orange-800 dark:bg-orange-950 dark:border-orange-700 dark:text-orange-200",
  red: "bg-red-50 border-red-300 text-red-800 dark:bg-red-950 dark:border-red-700 dark:text-red-200",
  pink: "bg-pink-50 border-pink-300 text-pink-800 dark:bg-pink-950 dark:border-pink-700 dark:text-pink-200",
  purple: "bg-purple-50 border-purple-300 text-purple-800 dark:bg-purple-950 dark:border-purple-700 dark:text-purple-200",
  indigo: "bg-indigo-50 border-indigo-300 text-indigo-800 dark:bg-indigo-950 dark:border-indigo-700 dark:text-indigo-200",
};

/** A coloured top edge, for count tiles. */
export const COLOR_EDGE: Record<PicklistColor, string> = {
  gray: "border-t-gray-400", blue: "border-t-blue-500", sky: "border-t-sky-500", teal: "border-t-teal-500", green: "border-t-green-600", lime: "border-t-lime-500",
  amber: "border-t-amber-500", orange: "border-t-orange-500", red: "border-t-red-600", pink: "border-t-pink-500", purple: "border-t-purple-500", indigo: "border-t-indigo-500",
};

/** Plain colours for the options of an open native dropdown (Chrome and Edge show them). */
export const COLOR_OPTION_BG: Record<PicklistColor, string> = {
  gray: "#F3F4F6", blue: "#EFF6FF", sky: "#F0F9FF", teal: "#F0FDFA", green: "#F0FDF4", lime: "#F7FEE7",
  amber: "#FFFBEB", orange: "#FFF7ED", red: "#FEF2F2", pink: "#FDF2F8", purple: "#FAF5FF", indigo: "#EEF2FF",
};

export const isColor = (c: unknown): c is PicklistColor => typeof c === "string" && (PICKLIST_COLORS as readonly string[]).includes(c);

/** Built-in colours, used until Settings has loaded. */
export const DEFAULT_STATUS_COLORS: Record<string, PicklistColor> = {
  new: "gray", contacted: "blue", following_up: "sky", replied: "amber", interested_meeting: "teal", won: "green", lost: "red", no_fit: "purple",
};
export const DEFAULT_PRIORITY_COLORS: Record<string, PicklistColor> = {
  LOW: "gray", MEDIUM: "blue", HIGH: "amber", IMPORTANT: "purple", URGENT: "orange", EMERGENCY: "red",
};
