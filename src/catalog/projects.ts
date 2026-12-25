import { join } from "node:path";
import { readFixture, type DocumentName, type FixtureDocument } from "../context/fixture-reader.ts";

const fixtures = new Map([
  ["atlas", "Atlas"],
  ["brisa", "Brisa"],
]);

export interface FixtureProject {
  schemaVersion: 1;
  id: string;
  name: string;
  source: string;
  logo: "missing";
}

export interface FixtureContext {
  schemaVersion: 1;
  project: FixtureProject;
  loadedAt: string;
  readme: FixtureDocument;
  rules: FixtureDocument;
}

// One in-memory session. Registration never grants access to arbitrary paths.
export class FixtureCatalog {
  #projects = new Map<string, FixtureProject>();
  #revoked = new Set<string>();

  register(id: string): FixtureProject {
    const name = fixtures.get(id);
    if (!name || this.#revoked.has(id)) throw new Error("project denied");
    const project: FixtureProject = {
      schemaVersion: 1, id, name, source: "fixture://" + id, logo: "missing",
    };
    this.#projects.set(id, project);
    try {
      this.context(id);
    } catch (error) {
      this.#projects.delete(id);
      throw error;
    }
    return { ...project };
  }

  list(): FixtureProject[] {
    return Array.from(this.#projects.values(), project => ({ ...project }));
  }

  revoke(id: string): void {
    this.#revoked.add(id);
  }

  remove(id: string): boolean {
    return this.#projects.delete(id);
  }

  read(id: string, name: DocumentName): FixtureDocument {
    if (!this.#projects.has(id) || this.#revoked.has(id)) throw new Error("project denied");
    return readFixture(join(import.meta.dirname, "fixtures", id), name);
  }

  context(id: string): FixtureContext {
    const project = this.#projects.get(id);
    if (!project) throw new Error("project denied");
    const readme = this.read(id, "README.md");
    const rules = this.read(id, "AGENTS.md");
    return { schemaVersion: 1, project: { ...project }, loadedAt: new Date().toISOString(), readme, rules };
  }
}
