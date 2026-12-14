import { savedUseOn, type UseOn, usedOn } from "@shared/accountUseOn";
import type { IntegrationKind } from "@shared/integrations";
import {
  useOnFirstMateRefusal as firstMateUseOnRefusal,
  useOnPanelRefusal as panelUseOnRefusal,
  useOnRosterFact as rosterUseOnFact,
  takesUseOn,
  useOnTaskRefusal as taskUseOnRefusal,
} from "@shared/integrationUseOn";
import type { IntegrationAnswer, IntegrationCaller } from "./binding";
import type { IntegrationRow } from "./connectionNames";
import { READER_REFUSED_KINDS } from "./readerReach";
import { type IntegrationProjects, IntegrationRefusal } from "./serviceTypes";
import type { IntegrationSettingsStore } from "./store";

/**
 * Use on at the integrations' door (docs/integrations.md, "Use on"):
 * which callers reach a row, the refusal one out of reach is served, the
 * project keys the first mate is told, and what the captain's save writes.
 * `IntegrationsService` stays the one door and the one writer and asks
 * this on every path a call takes; the rule itself is `usedOn`, and which
 * kinds take it `takesUseOn`.
 */

/**
 * A connection as the service reads it: its row and its Use on, absent for
 * All projects and for a kind that takes none, and empty while what was
 * saved for it could not be read, so it is used on no project.
 */
export type UseOnRow = IntegrationRow & { useOn?: UseOn };

export class IntegrationUseOn {
  constructor(
    private readonly host: {
      store: IntegrationSettingsStore;
      projects: IntegrationProjects;
      rows: () => UseOnRow[];
      rowName: (row: IntegrationRow) => string;
      isReader: (caller: IntegrationCaller) => boolean;
    },
  ) {}

  /**
   * Each connection's Use on from one read of the file, by its kind and id.
   * A file there that cannot be read leaves every connection that takes
   * Use on on no project until the captain saves its Use on again.
   */
  reader(): (kind: IntegrationKind, id: string) => { useOn?: UseOn } {
    const saved = this.host.store.readUseOn();
    return (kind, id) => {
      if (!takesUseOn(kind)) return {};
      const useOn = saved === "unreadable" ? [] : saved[id];
      return useOn ? { useOn } : {};
    };
  }

  /**
   * Use on's one rule (`usedOn`): a caller reaches a row on All projects or
   * one that lists its project, and work in no project only one on All
   * projects.
   */
  reaches(row: UseOnRow, caller: IntegrationCaller): boolean {
    return usedOn(row.useOn, this.projectOf(caller));
  }

  /**
   * The refusal a caller gets for a row its Use on leaves out, in words
   * that say what passes; undefined where it reaches the row.
   */
  refusal(row: UseOnRow, caller: IntegrationCaller): IntegrationAnswer | undefined {
    if (this.reaches(row, caller)) return undefined;
    const name = this.host.rowName(row);
    if (caller.kind === "panel") return { text: panelUseOnRefusal(name), refused: "refused" };
    if (caller.kind === "firstmate")
      return {
        text: firstMateUseOnRefusal({ name, usedOn: this.keysOf(row.useOn ?? []) }),
        refused: "refused",
      };
    const project = this.projectOf(caller);
    const named = project === null ? undefined : this.host.projects.named(project);
    const reader = this.host.isReader(caller);
    const reachable = this.host
      .rows()
      .filter(
        (other) =>
          this.reaches(other, caller) && !(reader && READER_REFUSED_KINDS.has(other.binding.kind)),
      )
      .map((other) => this.host.rowName(other));
    return {
      text: taskUseOnRefusal({ name, ...(named ? { project: named.name } : {}), reachable }),
      refused: "refused",
    };
  }

  /** The same refusal for the row under `id` as it reads now, once a call has waited. */
  refusalNow(id: string, caller: IntegrationCaller): IntegrationAnswer | undefined {
    const now = this.host.rows().find((entry) => entry.connection.id === id);
    return now ? this.refusal(now, caller) : undefined;
  }

  /** The keys of the projects a limited row is used on, as the first mate is told them. */
  keys(row: UseOnRow): { useOn?: string[] } {
    return row.useOn ? { useOn: this.keysOf(row.useOn) } : {};
  }

  /** The first mate's roster line's fact for a limited row. */
  rosterFact(row: UseOnRow): string | undefined {
    return row.useOn ? rosterUseOnFact(this.keysOf(row.useOn)) : undefined;
  }

  /**
   * The captain's Use on for one row (`IntegrationsService.setUseOn`):
   * `null` is All projects, a list Selected projects by id, each once.
   * An entry for an id no binding lists now stays: one signed out for a
   * while comes back under its limit, never wider. While the file cannot
   * be read, this save writes a new one in which every other connection
   * known here is used on no project until its own save, and the file
   * that could not be read is kept aside.
   */
  save(row: UseOnRow, projects: readonly string[] | null): void {
    if (!takesUseOn(row.binding.kind))
      throw new IntegrationRefusal(
        // i18n-exempt: answers only a request no view sends, since a row offers Use on only where `takesUseOn`.
        `${this.host.rowName(row)} takes no Use on: a project uses the sign-in of where it lives.`,
      );
    let limit: UseOn | undefined;
    try {
      limit = savedUseOn(projects);
    } catch (error) {
      throw new IntegrationRefusal(error instanceof Error ? error.message : String(error));
    }
    const { store } = this.host;
    const saved = store.readUseOn();
    const all: Record<string, UseOn> = saved !== "unreadable" ? saved : this.noneKnown();
    if (limit) all[row.connection.id] = limit;
    else delete all[row.connection.id];
    store.writeUseOn(all);
  }

  /**
   * Every connection known here that takes Use on, used on no project:
   * what a save writes for the others while the file cannot be read. It
   * reads both the saved references (`connections.json`), which keep a
   * connection signed out for a while, and the rows listed now, so neither
   * one's connection is missed.
   */
  private noneKnown(): Record<string, UseOn> {
    const rows = this.host.rows();
    const takesNone = new Set(
      rows.filter((row) => !takesUseOn(row.binding.kind)).map((row) => row.connection.id),
    );
    const ids = new Set([
      ...Object.keys(this.host.store.connections()),
      ...rows.map((row) => row.connection.id),
    ]);
    return Object.fromEntries([...ids].filter((id) => !takesNone.has(id)).map((id) => [id, []]));
  }

  /**
   * A removed connection's entry goes, so a later one under its id starts
   * on All projects; a file that cannot be read stays as it is.
   */
  forget(id: string): void {
    const saved = this.host.store.readUseOn();
    if (saved === "unreadable" || !saved[id]) return;
    delete saved[id];
    this.host.store.writeUseOn(saved);
  }

  /**
   * The project a caller's work belongs to: a task's own; the first mate's
   * own calls and a panel belong to none.
   */
  private projectOf(caller: IntegrationCaller): string | null {
    return caller.kind === "task" ? this.host.projects.of(caller.taskId) : null;
  }

  /** The keys of the projects a Use on lists, in its order; an id no project has now is left out. */
  private keysOf(useOn: readonly string[]): string[] {
    return useOn.flatMap((id) => this.host.projects.named(id)?.key ?? []);
  }
}
