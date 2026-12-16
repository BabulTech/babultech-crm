/**
 * The Claude models an administrator can choose for the AI features, with
 * Anthropic's published prices (US dollars per million tokens), used to
 * estimate what each call costs. Update when Anthropic changes its prices.
 */
export const AI_MODELS = [
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Lowest cost; quick and good for summaries", input: 0.10, output: 0.50, cacheRead: 0.01, fallback: false },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "Balanced cost and quality", input: 2, output: 10, cacheRead: 0.10, fallback: true },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "Best quality; highest cost", input: 4, output: 20, cacheRead: 0.20, fallback: true },
] as const;

export type AiModelId = (typeof AI_MODELS)[number]["id"];
export const DEFAULT_AI_MODEL: AiModelId = "claude-haiku-5-5";

export const AI_FEATURES = { summary: "Outreach summary", brief: "Brief me" } as const;
export type AiFeature = keyof typeof AI_FEATURES;

export const aiModel = (id: string) => AI_MODELS.find((m) => m.id === id) ?? null;

/** Estimated cost in US dollars of one call. Cache writes are billed at 1.25× input. */
export function aiCost(model: string, u: { input: number; output: number; cacheRead?: number; cacheWrite?: number }) {
  const m = aiModel(model);
  if (!m) return 0;
  return (u.input * m.input + u.output * m.output + (u.cacheRead ?? 0) * m.cacheRead + (u.cacheWrite ?? 0) * m.input * 1.25) / 1_000_000;
}
