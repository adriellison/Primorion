/**
 * The AIs the Primorion knows how to use, in the order they are shown. Pure code, shared with the interface.
 * The product takes as many as the operator has: nothing else may count them or name them one by one.
 * A new one is a line here plus its connector and its proofs in `real-executor.ts`.
 */
export const AIS = [
  { id: "claude-code", name: "Claude Code", company: "Anthropic", destination: "anthropic", sentTo: "à Anthropic" },
  { id: "codex", name: "Codex", company: "OpenAI", destination: "openai", sentTo: "à OpenAI" },
  { id: "gemini", name: "Gemini", company: "Google", destination: "google", sentTo: "ao Google" },
  { id: "opencode", name: "opencode", company: "equipe do opencode", destination: "opencode", sentTo: "ao opencode e a quem faz o modelo escolhido" },
] as const;
export type ProviderName = (typeof AIS)[number]["id"];
export const AI_IDS: readonly ProviderName[] = AIS.map(ai => ai.id);
export const AI_NAME = Object.fromEntries(AIS.map(ai => [ai.id, ai.name])) as Record<ProviderName, string>;
/** What the operator had already allowed when approval became a choice. Any AI added later starts out of the projects. */
export const FIRST_APPROVED: readonly ProviderName[] = ["claude-code", "codex"];
/** “a”, “a e b”, “a, b e c”. */
export const listed = (names: readonly string[]): string => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`;
