import { closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

export type DocumentName = "README.md" | "AGENTS.md";
export type FixtureDocument =
  | { status: "missing" }
  | { status: "loaded"; text: string };

// Internal I/O boundary. The caller supplies a trusted, static fixture directory.
export function readFixture(root: string, name: DocumentName): FixtureDocument {
  if (name !== "README.md" && name !== "AGENTS.md") throw new Error("document denied");
  try {
    if (!lstatSync(root).isDirectory() || realpathSync.native(root) !== root) {
      throw new Error("invalid fixture");
    }
    const path = join(root, name);
    const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!entry) return { status: "missing" };
    if (!entry.isFile() || entry.nlink !== 1n || realpathSync.native(path) !== path) {
      throw new Error("invalid entry");
    }
    const fd = openSync(path, "r");
    try {
      const file = fstatSync(fd, { bigint: true });
      if (file.dev !== entry.dev || file.ino !== entry.ino || file.nlink !== 1n ||
          !file.isFile() || file.size > 16384n) throw new Error("invalid file");
      return { status: "loaded", text: readFileSync(fd, "utf8") };
    } finally {
      closeSync(fd);
    }
  } catch {
    throw new Error("fixture inaccessible or unsafe");
  }
}
