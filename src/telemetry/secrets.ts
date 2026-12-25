/** Best-effort detection of well-known credential shapes. Not a guarantee. */
const SHAPES = [
  /gh[pousr]_[A-Za-z0-9]{20,}/g, /github_pat_[A-Za-z0-9_]{20,}/g, /\bsk-[A-Za-z0-9_-]{20,}/g, /AKIA[0-9A-Z]{16}/g,
  /xox[abprs]-[A-Za-z0-9-]{10,}/g, /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
const ASSIGNMENT =
  /(?<=\b(?:password|passwd|pwd|senha|secret|token|api[_-]?key)\s*[:=]\s*["']?)[^\s"';,<>{}$]{8,}/gi;
export function redactSecrets(text: string): string {
  return SHAPES.reduce((out, shape) => out.replace(shape, "[REDIGIDO]"), text).replace(ASSIGNMENT, "[REDIGIDO]");
}
/** Every unambiguous credential in the text, so a new one is noticed even where another already was. */
export const secretsIn = (text: string): string[] => SHAPES.flatMap(shape => text.match(shape) ?? []);
/** Only the unambiguous shapes, leaving ordinary text alone. */
export const hideSecrets = (text: string): string => SHAPES.reduce((out, shape) => out.replace(shape, "[REDIGIDO]"), text);
/** Unambiguous credential shapes only, so ordinary prose about tokens is accepted. */
export function containsSecret(text: string): boolean {
  return SHAPES.some(shape => text.search(shape) >= 0);
}
