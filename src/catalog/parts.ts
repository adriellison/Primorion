/** Folders of a project. Pure code, shared with the interface. */
export const PART_KINDS = { completo: "Front e back", front: "Front", back: "Back", banco: "Banco", documentos: "Documentos", outro: "Outro" } as const;
export type PartKind = keyof typeof PART_KINDS;
export type Part = Readonly<{ id: string; name: string; kind: PartKind; path: string; checks: readonly string[] }>;
/** A feature with its own scope: where its code lives inside the project. */
export type Module = Readonly<{
  id: string; projectId: string; name: string; description: string;
  targets: readonly Readonly<{ kind: PartKind; partId: string }>[]; createdAt: number;
}>;
export const MAIN_PART = "principal";

export function slugify(name: string): string {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "item";
}
/** The project's own folder first, then the extra ones. */
export function projectParts(project: Readonly<{ rootPath: string | null; mainKind: PartKind; checks: readonly string[]; parts: readonly Part[] }>): Part[] {
  if (!project.rootPath) return [];
  const name = project.rootPath.split(/[\\/]/).filter(Boolean).pop() ?? "projeto";
  return [{ id: MAIN_PART, name, kind: project.mainKind, path: project.rootPath, checks: project.checks }, ...project.parts];
}
