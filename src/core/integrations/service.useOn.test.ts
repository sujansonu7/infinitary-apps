import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DecisionAnswer } from "@shared/decisions";
import { SERVER_INTEGRATION_KINDS } from "@shared/forgeKinds";
import { integrationKindSchema } from "@shared/integrations";
import {
  useOnFirstMateRefusal as firstMateUseOnRefusal,
  useOnPanelRefusal as panelUseOnRefusal,
  takesUseOn,
  useOnTaskRefusal as taskUseOnRefusal,
} from "@shared/integrationUseOn";
import type { IntegrationAllowance, IntegrationAsk } from "@shared/writeAsk";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { githubIntegration, IntegrationSettingsStore, IntegrationsService } from ".";
import type { IntegrationActionSpec, IntegrationBinding } from "./binding";
import type { InsideJobModels } from "./insideJob";
import { READER_REFUSED_KINDS } from "./readerReach";
import type { IntegrationProjects, IntegrationsServiceOptions } from "./serviceTypes";

/**
 * Use on for integrations (docs/integrations.md, "Use on"): a caller
 * reaches a connection only when it is on All projects or lists the
 * caller's project, and work in no project - the first mate's own calls, a
 * panel - reaches only one on All projects. Every path a call can take
 * passes the one check, nothing is kept or prepared across a limit, and a
 * Use on change ends no yes the captain gave.
 */

const PROJECTS: Record<string, { key: string; name: string }> = {
  "p-acme": { key: "ACME", name: "Acme" },
  "p-api": { key: "API", name: "Api" },
  "p-blog": { key: "BLOG", name: "Blog" },
};

const TASKS: Record<string, string> = {
  "task-acme": "p-acme",
  "task-api": "p-api",
  "task-blog": "p-blog",
};

const REASON = "Post the release notes the task asks for.";

function notesActions(): IntegrationActionSpec[] {
  return [
    {
      name: "list_notes",
      label: "List notes",
      effect: "reads",
      description: "Lists every note.",
      input: z.strictObject({}),
    },
    {
      name: "add_note",
      label: "Add a note",
      effect: "changes",
      description: "Adds a note to one list.",
      input: z.strictObject({ list: z.string(), text: z.string() }),
      scope: (input) => {
        const { list } = input as { list: string };
        return { key: `list ${list}`, words: `notes in ${list}` };
      },
    },
  ];
}

const HOST_PROJECTS: IntegrationProjects = {
  of: (taskId) => TASKS[taskId] ?? null,
  named: (projectId) => PROJECTS[projectId],
};

function fixture(options: { projects?: IntegrationProjects; dir?: string } = {}) {
  const dir = options.dir ?? scratchDir("infinitary-use-on-");
  const store = new IntegrationSettingsStore(dir);
  const ran: string[] = [];
  const prepare = vi.fn(async () => {});
  const look = vi.fn(async () => ({
    cursor: "2",
    items: [{ id: "n-1", summary: "A note was added" }],
  }));
  const events = [{ name: "noted", label: "Noted", description: "A note was added.", every: 5 }];
  const binding: IntegrationBinding = {
    kind: "mcp",
    many: true,
    connections: () => [
      {
        id: "mcp-work",
        name: "Work Slack",
        account: "sam@acme.example",
        health: "ok",
        actions: notesActions(),
        events,
      },
      {
        id: "mcp-notes",
        name: "Notes",
        account: null,
        health: "ok",
        actions: notesActions(),
        events,
      },
    ],
    prepare,
    check: async () => {},
    remove: () => {},
    call: vi.fn(async (id: string, action: string) => {
      ran.push(`${id} ${action}`);
      return { text: `${action} ran` };
    }),
    look,
  };
  const unreached = async (): Promise<string> => {
    throw new Error("the gateway is not reached in this test");
  };
  const github = githubIntegration({
    signIns: {
      stateOf: () => "ok",
      loginOf: () => "octo",
      checkNow: async () => {},
      signOut: () => {},
    },
    gateway: { read: unreached, write: unreached, readAsSeat: unreached, writeAsSeat: unreached },
  });
  const kept = new Map<string, IntegrationAsk>();
  const allowances = new Map<string, IntegrationAllowance[]>();
  const present = vi.fn();
  const panelCards: string[] = [];
  const audit = vi.fn();
  const push = vi.fn();
  const service = new IntegrationsService({
    bindings: [github, binding],
    store,
    audit,
    push,
    asks: {
      keep: (_taskId, ask) => {
        kept.set(ask.id, ask);
      },
      present,
      keepForFirstmate: (ask) => {
        kept.set(ask.id, ask);
        return `integration-ask-${ask.id}`;
      },
      keepForPanel: (ask) => {
        kept.set(ask.id, ask);
        panelCards.push(ask.id);
        return { card: `card-${ask.id}` };
      },
      take: (_taskId, id) => {
        const ask = kept.get(id);
        if (!ask || ask.sentAt !== undefined) return { refused: "already taken or absent" };
        ask.sentAt = Date.now();
        return { ask };
      },
      record: (_taskId, id, outcome) => {
        const ask = kept.get(id);
        if (ask) ask.outcome = outcome;
      },
      allow: (taskId, allowance) => {
        allowances.set(taskId, [...(allowances.get(taskId) ?? []), allowance]);
      },
      allowances: (taskId) => allowances.get(taskId) ?? [],
    },
    projects: options.projects ?? HOST_PROJECTS,
  });
  const reads = vi.fn();
  const panel = service.forPanel({
    key: "workspace:board",
    title: "Board",
    uses: [
      {
        integration: "Work Slack",
        actions: ["list_notes"],
        events: ["noted"],
        why: "Shows the notes.",
      },
      { integration: "Notes", actions: ["list_notes"], events: ["noted"], why: "Shows the notes." },
    ],
    reads,
  });
  const latest = () => [...kept.values()].at(-1);
  return {
    dir,
    store,
    service,
    binding,
    prepare,
    look,
    ran,
    kept,
    allowances,
    present,
    panelCards,
    audit,
    push,
    panel,
    reads,
    latest,
  };
}

const names = (list: Record<string, unknown>[]) => list.map((entry) => entry.name);

describe("Use on at the integrations' door", () => {
  it("lets a task in a listed project call, and refuses one in another before anything is prepared, kept or audited", async () => {
    const f = fixture();
    f.service.setUseOn("mcp-work", ["p-acme", "p-api"]);
    f.service.setRule("mcp-work", "list_notes", true);
    f.service.setRule("mcp-notes", "list_notes", true);
    expect((await f.service.forTask("task-acme").call("Work Slack", "list_notes", {})).text).toBe(
      "list_notes ran",
    );
    f.prepare.mockClear();
    f.audit.mockClear();
    const asksBefore = f.kept.size;
    const refused = await f.service
      .forTask("task-blog")
      .call("Work Slack", "add_note", { list: "x", text: "y" }, undefined, REASON);
    expect(refused).toEqual({
      text: taskUseOnRefusal({
        name: "Work Slack",
        project: "Blog",
        reachable: ["GitHub", "Notes"],
      }),
      refused: "refused",
    });
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.kept.size).toBe(asksBefore);
    expect(f.present).not.toHaveBeenCalled();
    expect(f.audit).not.toHaveBeenCalled();
    expect(f.ran).toEqual(["mcp-work list_notes"]);
    // The connection's other row is unchanged for the same task.
    expect((await f.service.forTask("task-blog").call("Notes", "list_notes", {})).text).toBe(
      "list_notes ran",
    );
    // A task the host no longer holds belongs to no project.
    const gone = await f.service.forTask("task-gone").call("Work Slack", "list_notes", {});
    expect(gone.text).toBe(
      taskUseOnRefusal({ name: "Work Slack", reachable: ["GitHub", "Notes"] }),
    );
  });

  it("leaves the row out of a crewmate's list and refuses its show; a reader's the same", async () => {
    const f = fixture();
    f.service.setUseOn("mcp-work", ["p-acme"]);
    const blog = f.service.forTask("task-blog");
    expect(names(await blog.list())).not.toContain("Work Slack");
    expect(names(await blog.list())).toContain("Notes");
    expect(await blog.show("Work Slack")).toMatchObject({ refused: "refused" });
    expect(await blog.show("mcp-work")).toMatchObject({ refused: "refused" });
    const acme = f.service.forTask("task-acme");
    const listed = await acme.list();
    expect(names(listed)).toContain("Work Slack");
    // Which other projects use it is the first mate's to know.
    expect(listed.find((entry) => entry.name === "Work Slack")).not.toHaveProperty("useOn");
    expect(await acme.show("Work Slack")).not.toHaveProperty("useOn");
    expect(await acme.show("Work Slack")).toMatchObject({ integration: "Work Slack" });

    const reader = f.service.forReader("task-blog");
    expect(names(await reader.list())).toEqual(["Notes"]);
    expect(await reader.show("Work Slack")).toMatchObject({ refused: "refused" });
    expect(await f.service.forReader("task-acme").show("Work Slack")).not.toHaveProperty("useOn");
  });

  it("refuses the first mate on a limited row and runs it on one on All projects, while its roster names where each is used", async () => {
    const f = fixture();
    f.service.setUseOn("mcp-work", ["p-acme", "p-api"]);
    f.service.setRule("mcp-work", "list_notes", true);
    f.service.setRule("mcp-notes", "list_notes", true);
    expect(await f.service.call({ kind: "firstmate" }, "Work Slack", "list_notes", {})).toEqual({
      text: firstMateUseOnRefusal({ name: "Work Slack", usedOn: ["ACME", "API"] }),
      refused: "refused",
    });
    expect(f.kept.size).toBe(0);
    expect((await f.service.call({ kind: "firstmate" }, "Notes", "list_notes", {})).text).toBe(
      "list_notes ran",
    );
    const roster = f.service.roster();
    expect(roster.find((entry) => entry.name === "Work Slack")).toMatchObject({
      useOn: ["ACME", "API"],
    });
    expect(roster.find((entry) => entry.name === "Notes")).not.toHaveProperty("useOn");
    expect(f.service.show("Work Slack")).toMatchObject({ useOn: ["ACME", "API"] });
    expect(f.service.show("Notes")).not.toHaveProperty("useOn");
    const line = f.service.rosterLine() ?? "";
    expect(line).toContain("Work Slack (signed in as sam@acme.example, used only on ACME, API)");
    expect(line).toContain("; Notes");
    expect(line).not.toContain("Notes (");
    // An id no project has now is left out of the keys.
    f.service.setUseOn("mcp-work", ["p-removed", "p-api"]);
    expect(f.service.show("Work Slack")).toMatchObject({ useOn: ["API"] });
  });

  it("refuses a panel's call, show and look as the app's own, leaves the row out of its list, and tells its reads nothing", async () => {
    const f = fixture();
    f.service.setUseOn("mcp-work", ["p-acme"]);
    const words = { text: panelUseOnRefusal("Work Slack"), refused: "refused" };
    expect(await f.panel.call("Work Slack", "list_notes", {})).toEqual(words);
    expect(f.panel.show("Work Slack")).toEqual(words);
    expect(await f.panel.look("Work Slack", "noted", null)).toEqual(words);
    expect(f.panel.every("Work Slack", "noted")).toBeUndefined();
    expect(names(f.panel.list())).toEqual(["Notes"]);
    expect(f.reads).not.toHaveBeenCalled();
    expect(f.panelCards).toEqual([]);
    expect(f.look).not.toHaveBeenCalled();
    // A row on All projects still answers the panel.
    expect(f.panel.every("Notes", "noted")).toBe(5);
    expect(await f.panel.look("Notes", "noted", null)).toMatchObject({ cursor: "2" });
  });

  it("refuses a hold's look as its task outside the listed projects, and leaves a rule's own look to the Scheduler", async () => {
    const f = fixture();
    f.service.setUseOn("mcp-work", ["p-acme"]);
    await expect(
      f.service.look("mcp-work", "noted", null, undefined, undefined, {
        kind: "task",
        taskId: "task-blog",
      }),
    ).rejects.toThrow("not used on this task's project");
    expect(f.look).not.toHaveBeenCalled();
    await f.service.look("mcp-work", "noted", null, undefined, undefined, {
      kind: "task",
      taskId: "task-acme",
    });
    // The Scheduler reads the rule's project against the listened event's Use on.
    await f.service.look("mcp-work", "noted", null);
    expect(f.look).toHaveBeenCalledTimes(2);
    expect(f.service.listenable("Work Slack", "noted")).toMatchObject({ useOn: ["p-acme"] });
    expect(f.service.listenable("Notes", "noted")).not.toHaveProperty("useOn");
  });

  it("refuses a row asked ahead the same way, and keeps nothing for it", async () => {
    const f = fixture();
    f.service.setUseOn("mcp-work", ["p-acme"]);
    const ahead = await f.service
      .forTask("task-blog")
      .ahead?.([
        { name: "Work Slack", action: "add_note", input: { list: "x", text: "y" }, reason: REASON },
      ]);
    expect(JSON.stringify(ahead)).toContain("is not used on this task's project (Blog)");
    expect(f.kept.size).toBe(0);
    expect(f.present).not.toHaveBeenCalled();
  });

  it("refuses an ask kept before Use on narrowed on the captain's click, and spends it", async () => {
    const f = fixture();
    const asked = await f.service
      .forTask("task-blog")
      .call("Work Slack", "add_note", { list: "x", text: "y" }, undefined, REASON);
    expect(asked.refused).toBe("refused");
    const ask = f.latest();
    if (!ask) throw new Error("the call kept no ask");
    f.service.setUseOn("mcp-work", ["p-acme"]);
    const sent = await f.service.sendAsk("task-blog", ask.id, "always");
    expect(sent.ok).toBe(false);
    expect(sent.outcome).toMatchObject({
      kind: "refused",
      why: expect.stringContaining("is not used on this task's project (Blog)"),
    });
    expect(f.ran).toEqual([]);
    expect(f.service.view().integrations.find((row) => row.id === "mcp-work")?.actions).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "add_note", rule: "ask" })]),
    );
    expect((await f.service.sendAsk("task-blog", ask.id, "once")).ok).toBe(false);
    // The first mate's ask, kept on All projects, is refused the same way once narrowed.
    await f.service.call(
      { kind: "firstmate" },
      "Notes",
      "add_note",
      { list: "x", text: "y" },
      REASON,
    );
    const own = f.latest();
    if (!own) throw new Error("the first mate's call kept no ask");
    f.service.setUseOn("mcp-notes", ["p-acme"]);
    const ownSent = await f.service.sendAsk("firstmate-row", own.id, "once");
    expect(ownSent.outcome).toMatchObject({
      kind: "refused",
      why: firstMateUseOnRefusal({ name: "Notes", usedOn: ["ACME"] }),
    });
    expect(f.ran).toEqual([]);
  });

  it("is built only with the host's projects, and a task whose project the host cannot tell reaches only rows on All projects", async () => {
    const store = new IntegrationSettingsStore(scratchDir("infinitary-use-on-required-"));
    // @ts-expect-error `projects` is required: a service built without them would serve a limited row to every task.
    const without: IntegrationsServiceOptions = { bindings: [], store };
    expect(without).not.toHaveProperty("projects");

    const f = fixture({ projects: { of: () => null, named: () => undefined } });
    f.service.setRule("mcp-work", "list_notes", true);
    // With no Use on set, every caller reaches every row as before.
    expect(names(await f.service.forTask("task-acme").list())).toContain("Work Slack");
    f.service.setUseOn("mcp-work", ["p-acme"]);
    expect(names(await f.service.forTask("task-acme").list())).not.toContain("Work Slack");
    const call = await f.service.forTask("task-acme").call("Work Slack", "list_notes", {});
    expect(call.refused).toBe("refused");
    expect(f.ran).toEqual([]);
  });

  it("names to a crewmate or a reader only the rows its project may use when a name answers to none", async () => {
    const f = fixture();
    f.service.setUseOn("mcp-work", ["p-acme"]);
    for (const reach of [f.service.forTask("task-blog"), f.service.forReader("task-blog")]) {
      for (const answer of [
        await reach.show("Wrok Slack"),
        await reach.call("Wrok Slack", "list_notes", {}),
      ]) {
        expect(answer).toMatchObject({ refused: "invalid" });
        expect(JSON.stringify(answer)).toContain("No integration named");
        expect(JSON.stringify(answer)).toContain("Notes");
        expect(JSON.stringify(answer)).not.toContain("Work Slack");
      }
    }
    // The first mate is told every name.
    expect(JSON.stringify(f.service.show("Wrok Slack"))).toContain("Work Slack");
    expect(JSON.stringify(await f.service.forTask("task-acme").show("Wrok"))).toContain(
      "Work Slack",
    );
  });
});

describe("setting Use on", () => {
  it("saves each project once, refuses an empty list and a forge row, restores All projects with null, and pushes the view", () => {
    const f = fixture();
    f.push.mockClear();
    const view = f.service.setUseOn("mcp-work", ["p-acme", "p-api", "p-acme"]);
    expect(view.integrations.find((row) => row.id === "mcp-work")?.useOn).toEqual([
      "p-acme",
      "p-api",
    ]);
    expect(view.integrations.find((row) => row.id === "mcp-notes")).not.toHaveProperty("useOn");
    expect(f.push).toHaveBeenCalledTimes(1);
    expect(JSON.parse(readFileSync(join(f.dir, "use-on.json"), "utf8"))).toEqual({
      "mcp-work": ["p-acme", "p-api"],
    });
    expect(() => f.service.setUseOn("mcp-work", [])).toThrow("Choose at least one project");
    expect(() => f.service.setUseOn("github", ["p-acme"])).toThrow("takes no Use on");
    expect(() => f.service.setUseOn("mcp-nothing", ["p-acme"])).toThrow();
    expect(f.service.view().integrations.find((row) => row.id === "mcp-work")?.useOn).toEqual([
      "p-acme",
      "p-api",
    ]);
    f.service.setUseOn("mcp-work", null);
    expect(f.service.view().integrations.find((row) => row.id === "mcp-work")).not.toHaveProperty(
      "useOn",
    );
    expect(JSON.parse(readFileSync(join(f.dir, "use-on.json"), "utf8"))).toEqual({});
  });

  it("leaves settings.json byte for byte as it was", () => {
    const f = fixture();
    f.service.configure("mcp-work", { name: "Acme Slack", paused: true });
    const before = readFileSync(join(f.dir, "settings.json"));
    f.service.setUseOn("mcp-work", ["p-acme"]);
    f.service.setUseOn("mcp-notes", ["p-blog"]);
    f.service.setUseOn("mcp-work", null);
    expect(readFileSync(join(f.dir, "settings.json")).equals(before)).toBe(true);
    // A settings change keeps Use on, which settings.json never holds.
    f.service.configure("mcp-notes", { paused: true });
    expect(f.service.view().integrations.find((row) => row.id === "mcp-notes")?.useOn).toEqual([
      "p-blog",
    ]);
    expect(readFileSync(join(f.dir, "settings.json"), "utf8")).not.toContain("p-blog");
  });

  it("forgets the limit with the connection, so a later one under the same id starts on All projects", async () => {
    const f = fixture();
    f.service.setUseOn("mcp-work", ["p-acme"]);
    f.service.setUseOn("mcp-notes", ["p-acme"]);
    await f.service.remove("mcp-work");
    expect(f.store.readUseOn()).toEqual({ "mcp-notes": ["p-acme"] });
    expect(f.service.view().integrations.find((row) => row.id === "mcp-work")).not.toHaveProperty(
      "useOn",
    );
  });

  it("keeps the limit on the id when it is signed in again as another account, and while a binding lists it no longer", () => {
    const dir = scratchDir("infinitary-use-on-slot-");
    const store = new IntegrationSettingsStore(dir);
    let account = "sam@home.example";
    let listed = true;
    const binding: IntegrationBinding = {
      kind: "google",
      connections: () =>
        listed
          ? [{ id: "google", name: "Google", account, health: "ok", actions: notesActions() }]
          : [],
      check: async () => {},
      remove: () => {},
      call: async () => ({ text: "ran" }),
    };
    const open = () =>
      new IntegrationsService({ bindings: [binding], store, projects: HOST_PROJECTS });
    open().setUseOn("google", ["p-blog"]);
    account = "sam@acme.example";
    expect(open().view().integrations[0]?.useOn).toEqual(["p-blog"]);
    listed = false;
    expect(open().view().integrations).toEqual([]);
    listed = true;
    expect(open().view().integrations[0]?.useOn).toEqual(["p-blog"]);
  });

  it("ends no Always allow, saved place or task's yes, which work again once the project is listed", async () => {
    const f = fixture();
    const blog = f.service.forTask("task-blog");
    f.service.setRule("mcp-work", "list_notes", true);
    // A saved place: Always allow here on one list.
    await blog.call("Work Slack", "add_note", { list: "home", text: "a" }, undefined, REASON);
    const place = f.latest();
    if (!place) throw new Error("the call kept no ask");
    expect((await f.service.sendAsk("task-blog", place.id, "always")).ok).toBe(true);
    // A task's yes: Allow for the rest of this task on another list.
    await blog.call("Work Slack", "add_note", { list: "work", text: "b" }, undefined, REASON);
    const task = f.latest();
    if (!task) throw new Error("the call kept no ask");
    expect((await f.service.sendAsk("task-blog", task.id, "task")).ok).toBe(true);
    const files = ["action-approvals.json", "place-approvals.json", "rule-marks.json"];
    const before = files.map((file) => readFileSync(join(f.dir, file), "utf8"));
    const yesesBefore = JSON.stringify(f.allowances.get("task-blog"));
    const placesBefore = f.service.places();

    f.service.setUseOn("mcp-work", ["p-acme"]);
    expect((await blog.call("Work Slack", "list_notes", {})).refused).toBe("refused");
    expect(files.map((file) => readFileSync(join(f.dir, file), "utf8"))).toEqual(before);
    expect(JSON.stringify(f.allowances.get("task-blog"))).toBe(yesesBefore);
    expect(f.service.places()).toEqual(placesBefore);

    f.service.setUseOn("mcp-work", ["p-acme", "p-blog"]);
    const ranBefore = f.ran.length;
    const asksBefore = f.kept.size;
    expect((await blog.call("Work Slack", "list_notes", {})).refused).toBeUndefined();
    expect(
      (await blog.call("Work Slack", "add_note", { list: "home", text: "c" }, undefined, REASON))
        .refused,
    ).toBeUndefined();
    expect(
      (await blog.call("Work Slack", "add_note", { list: "work", text: "d" }, undefined, REASON))
        .refused,
    ).toBeUndefined();
    expect(f.ran.length).toBe(ranBefore + 3);
    expect(f.kept.size).toBe(asksBefore);
  });
});

describe("a call placed inside a job once Use on leaves the project out", () => {
  it("runs nothing and raises no card", async () => {
    const store = new IntegrationSettingsStore(scratchDir("infinitary-use-on-job-"));
    const writes: string[] = [];
    // The forge's write action, on a kind that takes Use on, so its scope can place a call.
    const forge = githubIntegration({
      signIns: {
        stateOf: () => "ok",
        loginOf: () => "octo",
        checkNow: async () => {},
        signOut: () => {},
      },
      gateway: {
        read: async () => "[]",
        readAsSeat: async () => "[]",
        write: async (taskId, input) => {
          writes.push(`${taskId} ${input.method} ${input.path}`);
          return "{}";
        },
        writeAsSeat: async () => "{}",
      },
    });
    const binding: IntegrationBinding = { ...forge, kind: "mcp" };
    let service: IntegrationsService | undefined;
    let narrow = false;
    const models: InsideJobModels = {
      switchMark: () => 0,
      allowsUse: (id) => id === "inside-job",
      decide: async () => {
        // The captain narrows Use on while the model reads the call.
        if (narrow) service?.setUseOn("github", ["p-acme"]);
        return {
          job: { value: "inside", outcome: "answered", version: "ij1" } as DecisionAnswer,
        };
      },
    };
    const kept = new Map<string, IntegrationAsk>();
    const allowances = new Map<string, IntegrationAllowance[]>();
    const present = vi.fn();
    service = new IntegrationsService({
      bindings: [binding],
      store,
      asks: {
        keep: (_taskId, ask) => {
          kept.set(ask.id, ask);
        },
        present,
        take: (_taskId, id) => {
          const ask = kept.get(id);
          if (!ask || ask.sentAt !== undefined) return { refused: "already taken or absent" };
          ask.sentAt = Date.now();
          return { ask };
        },
        record: () => {},
        allow: (taskId, allowance) => {
          allowances.set(taskId, [...(allowances.get(taskId) ?? []), allowance]);
        },
        allowances: (taskId) => allowances.get(taskId) ?? [],
        declines: () => [],
      },
      jobs: { models: () => models, note: () => {} },
      projects: HOST_PROJECTS,
    });
    const write = (path: string, reason = "Next step of the job.") =>
      service
        .forTask("task-blog")
        .call("GitHub", "write", { method: "PUT", path, body: "{}" }, undefined, reason);
    // The captain's Allow for this task on the scratch repository's first change.
    await service
      .forTask("task-blog")
      .call(
        "GitHub",
        "write",
        { method: "POST", path: "/repos/octo/scratch/forks", body: "{}" },
        undefined,
        "Live check you allowed: fork the scratch repository into octo-org.",
      );
    const first = [...kept.values()].at(-1);
    if (!first) throw new Error("the call kept no ask");
    await service.sendAsk("task-blog", first.id, "task");
    expect((await write("/repos/octo-org/scratch/contents/a.txt")).refused).toBeUndefined();
    expect(writes).toHaveLength(2);

    narrow = true;
    const asksBefore = kept.size;
    const answer = await write("/repos/octo-org/scratch/contents/b.txt");
    expect(answer).toMatchObject({
      refused: "refused",
      text: expect.stringContaining("is not used on this task's project (Blog)"),
    });
    expect(writes).toHaveLength(2);
    expect(kept.size).toBe(asksBefore);
    // The task's yes stays for when the project is listed again.
    expect(allowances.get("task-blog")).toHaveLength(1);
  });
});

describe("a Use on file that cannot be read", () => {
  const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => {});

  it("leaves every row that takes Use on reaching no caller, and says so on the row, until the captain saves it again", async () => {
    const dir = scratchDir("infinitary-use-on-unreadable-");
    writeFileSync(join(dir, "use-on.json"), '{"mcp-work": ["p-acme"');
    const warn = quiet();
    try {
      const f = fixture({ dir });
      f.service.setRule("mcp-notes", "list_notes", true);
      const view = f.service.view().integrations;
      expect(view.find((row) => row.id === "mcp-work")?.useOn).toEqual([]);
      expect(view.find((row) => row.id === "mcp-notes")?.useOn).toEqual([]);
      // A forge row takes no Use on, so it stays as it was.
      expect(view.find((row) => row.id === "github")).not.toHaveProperty("useOn");
      expect(names(await f.service.forTask("task-acme").list())).toEqual(["GitHub", "Tasks"]);
      expect((await f.service.forTask("task-acme").call("Notes", "list_notes", {})).refused).toBe(
        "refused",
      );
      expect((await f.service.call({ kind: "firstmate" }, "Notes", "list_notes", {})).text).toBe(
        firstMateUseOnRefusal({ name: "Notes", usedOn: [] }),
      );
      expect(f.service.rosterLine()).toContain("Notes (used on no project there is now)");

      // The captain's save of one row writes a new file; every other row stays used on no project.
      f.service.setUseOn("mcp-notes", null);
      expect(JSON.parse(readFileSync(join(dir, "use-on.json"), "utf8"))).toEqual({
        "mcp-work": [],
      });
      expect(readFileSync(join(dir, "use-on.unreadable.json"), "utf8")).toBe(
        '{"mcp-work": ["p-acme"',
      );
      expect((await f.service.forTask("task-acme").call("Notes", "list_notes", {})).text).toBe(
        "list_notes ran",
      );
      expect(names(await f.service.forTask("task-acme").list())).not.toContain("Work Slack");
      f.service.setUseOn("mcp-work", ["p-acme"]);
      expect(names(await f.service.forTask("task-acme").list())).toContain("Work Slack");
      expect(JSON.parse(readFileSync(join(dir, "use-on.json"), "utf8"))).toEqual({
        "mcp-work": ["p-acme"],
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps every entry that reads, keeps one that does not used on no project, and never writes it wider", async () => {
    const dir = scratchDir("infinitary-use-on-entry-");
    const broken = '{"mcp-work":"p-acme","mcp-notes":["p-blog"]}';
    writeFileSync(join(dir, "use-on.json"), broken);
    const warn = quiet();
    try {
      const f = fixture({ dir });
      const view = f.service.view().integrations;
      expect(view.find((row) => row.id === "mcp-work")?.useOn).toEqual([]);
      expect(view.find((row) => row.id === "mcp-notes")?.useOn).toEqual(["p-blog"]);
      expect(names(await f.service.forTask("task-acme").list())).not.toContain("Work Slack");
      // Another row's save keeps the entry it could not read used on no project, and the old file aside.
      f.service.setUseOn("mcp-notes", ["p-blog", "p-api"]);
      expect(JSON.parse(readFileSync(join(dir, "use-on.json"), "utf8"))).toEqual({
        "mcp-work": [],
        "mcp-notes": ["p-blog", "p-api"],
      });
      expect(readFileSync(join(dir, "use-on.unreadable.json"), "utf8")).toBe(broken);
      expect(names(await f.service.forTask("task-acme").list())).not.toContain("Work Slack");
      // Removing a row while the file cannot be read leaves the file as it is.
      writeFileSync(join(dir, "use-on.json"), "{");
      await f.service.remove("mcp-work");
      expect(readFileSync(join(dir, "use-on.json"), "utf8")).toBe("{");
    } finally {
      warn.mockRestore();
    }
    expect(existsSync(join(dir, "settings.json"))).toBe(false);
  });
});

describe("a Use on file that turns unreadable again", () => {
  it("warns once each time it turns unreadable, not on every read while it stays so", () => {
    const dir = scratchDir("infinitary-use-on-warn-");
    const store = new IntegrationSettingsStore(dir);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      writeFileSync(join(dir, "use-on.json"), "{");
      for (let read = 0; read < 3; read += 1) expect(store.readUseOn()).toBe("unreadable");
      expect(warn).toHaveBeenCalledTimes(1);
      writeFileSync(join(dir, "use-on.json"), '{"mcp-work":["p-acme"]}');
      expect(store.readUseOn()).toEqual({ "mcp-work": ["p-acme"] });
      writeFileSync(join(dir, "use-on.json"), '{"mcp-work":"p-acme"}');
      store.readUseOn();
      store.readUseOn();
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps each unreadable file aside under a name of its own, and leaves a signed-out connection used on no project", () => {
    const dir = scratchDir("infinitary-use-on-aside-");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const f = fixture({ dir });
      f.service.view();
      // A connection signed out for a while keeps its saved reference, with no row now.
      const refs = JSON.parse(readFileSync(join(dir, "connections.json"), "utf8"));
      writeFileSync(
        join(dir, "connections.json"),
        JSON.stringify({ ...refs, "mcp-away": { ref: "c-away", account: null } }),
      );
      writeFileSync(join(dir, "use-on.json"), "{");
      f.service.setUseOn("mcp-notes", null);
      expect(JSON.parse(readFileSync(join(dir, "use-on.json"), "utf8"))).toEqual({
        "mcp-work": [],
        "mcp-away": [],
      });
      expect(readFileSync(join(dir, "use-on.unreadable.json"), "utf8")).toBe("{");
      // A later unreadable file is kept beside the first, never over it.
      writeFileSync(join(dir, "use-on.json"), "[");
      f.service.setUseOn("mcp-notes", null);
      expect(readFileSync(join(dir, "use-on.unreadable.json"), "utf8")).toBe("{");
      expect(readFileSync(join(dir, "use-on.unreadable-2.json"), "utf8")).toBe("[");
    } finally {
      warn.mockRestore();
    }
  });
});

describe("the kinds a reader is refused", () => {
  it("are the forge kinds, which take no Use on, as the inbox takes none", () => {
    const forges = ["github", ...SERVER_INTEGRATION_KINDS];
    expect([...READER_REFUSED_KINDS].sort()).toEqual([...forges].sort());
    expect(integrationKindSchema.options.filter((kind) => !takesUseOn(kind)).sort()).toEqual(
      [...forges, "inbox"].sort(),
    );
  });
});
