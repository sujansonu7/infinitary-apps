import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import {
  githubIntegration,
  IntegrationSettingsStore,
  IntegrationsService,
} from "../../../integrations";
import { GithubGatewayService } from "../../../orchestrator/githubGateway";
import { Scheduler } from "../../../orchestrator/scheduler";
import { renderWake } from "../../../orchestrator/wakes";
import { openInMemoryDatabase } from "../../../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../../../storage/inboxStore";
import { ScheduleStore } from "../../../storage/scheduleStore";
import { TaskService } from "../../../tasks/taskService";
import { RepoRegistry } from "../../../workspace/repoRegistry";
import { GitHubForge } from "./githubForge";

/**
 * INF-7341's plan, part 4, which the captain chose to build now ("Build it
 * now, as a fourth part"): a planned part can wait for an outside event,
 * "such as another project's release". The GitHub integration tells "A
 * release is published" in a repository, so a part can wait for the model
 * runtime library's release this app builds on. These drive a rule through
 * the real Scheduler, integrations service, GitHub binding and gateway
 * against a stand-in GitHub that answers in GitHub's shapes. The releases
 * are that library's as GitHub listed them on Nov 28, trimmed to the fields
 * GitHub sends that matter here.
 */

const REPO = "earendil-works/pi";

type StandInRelease = {
  id: number;
  tag_name: string;
  name: string;
  draft: boolean;
  prerelease: boolean;
  created_at: string;
  published_at: string | null;
  html_url: string;
};

const release = (
  id: number,
  tag: string,
  created: string,
  published: string | null,
  fields: Partial<StandInRelease> = {},
): StandInRelease => ({
  id,
  tag_name: tag,
  name: tag,
  draft: false,
  prerelease: false,
  created_at: created,
  published_at: published,
  html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
  ...fields,
});

const V1_6_0 = release(452607857, "v1.6.0", "2026-11-20T10:44:20Z", "2026-11-20T11:35:03Z");
const V1_6_1 = release(458140061, "v1.6.1", "2026-11-25T13:14:32Z", "2026-11-25T13:41:35Z");
const V1_7_0 = release(460847513, "v1.7.0", "2026-11-27T16:34:59Z", "2026-11-27T17:01:43Z");

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

/** GitHub as it stood: `releases` newest first, as GitHub lists them. */
async function setup(releases: StandInRelease[], at: string) {
  const github = { releases };
  const server = createServer(async (req, res) => {
    for await (const _ of req);
    const url = new URL(req.url ?? "/", "http://stand-in");
    res.writeHead(url.pathname === `/repos/${REPO}/releases` ? 200 : 404, {
      "Content-Type": "application/json",
    });
    res.end(
      JSON.stringify(
        url.pathname === `/repos/${REPO}/releases`
          ? github.releases.slice(0, Number(url.searchParams.get("per_page") ?? 30))
          : { message: "Not Found" },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const root = scratchDir("fm-github-releases-");
  const db = openInMemoryDatabase();
  cleanup.push(() => {
    db.close();
  });
  let now = Date.parse(at);
  const tasks = new TaskService({ db, strict: true, now: () => now });
  const gateway = new GithubGatewayService({
    tasks,
    repos: new RepoRegistry(db, join(root, "fleet")),
    forgeFor: () => {
      throw new Error("no project forge in this test");
    },
    accountForge: (host = "github.com") =>
      new GitHubForge(
        { kind: "github", host, dir: "" },
        {
          apiBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          token: async () => "gho_fixture_owned_by_app",
        },
      ),
    readChecks: async () => "",
    now: () => now,
    sleep: async () => {},
  });
  const integrations = new IntegrationsService({
    projects: { of: () => null, named: () => undefined },
    bindings: [
      githubIntegration({
        signIns: {
          stateOf: () => "ok",
          loginOf: () => "kunchenguid",
          checkNow: async () => {},
          signOut: () => {},
        },
        gateway: {
          read: (task, input, through) => gateway.read(task, input, through),
          write: (task, input, through) => gateway.write(task, input, through, true),
          readAsSeat: (input) => gateway.readAsSeat(input),
          writeAsSeat: (input) => gateway.writeAsSeat(input),
          readForLook: (input) => gateway.readForLook(input),
        },
        now: () => now,
      }),
    ],
    store: new IntegrationSettingsStore(join(root, "integrations")),
  });
  const inbox = new InboxStore(db);
  const scheduler = new Scheduler({
    store: new ScheduleStore(db),
    notify: (wake, origin) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin),
    inbox,
    broadcastEvent: () => {},
    now: () => now,
    events: {
      find: (integration, event) => integrations.listenable(integration, event),
      look: (integration, event, cursor, filter, connection) =>
        integrations.look(integration, event, cursor, filter, connection),
    },
  });
  /** The app's tick, five minutes on (the event's cadence), with its looks answered. */
  const tick = async () => {
    for (const _ of [1, 2, 3, 4, 5]) {
      now += 60_000;
      scheduler.tick(now);
      await scheduler.settled();
    }
  };
  const served = () => inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => renderWake(row));
  const rule = (filter: Record<string, string>) =>
    scheduler.create(
      { kind: "event", integration: "GitHub", event: "release_published", filter },
      "The runtime library shipped: {{events}}",
      true,
      "Runtime library release",
    );
  return { github, integrations, scheduler, tick, served, rule };
}

describe("GitHub's release event (INF-7341 part 4)", () => {
  it("lists the event with the repository required and an at-least version", async () => {
    const { integrations } = await setup([V1_6_1], "2026-11-26T00:00:00Z");
    const listened = integrations.listenable("github", "release_published");
    expect(listened?.label).toBe("A release is published");
    expect(listened?.filters?.map((f) => [f.name, f.required ?? false])).toEqual([
      ["repository", true],
      ["at_least", false],
    ]);
  });

  it("refuses a rule that names no repository, or an at-least that is no version", async () => {
    const { rule } = await setup([V1_6_1], "2026-11-26T00:00:00Z");
    expect(() => rule({ repository: "pi" })).toThrow(/owner\/name/);
    expect(() => rule({ repository: REPO, at_least: "next" })).toThrow(/"next" is not one/);
  });

  it("tells a release published after the rule started, and none from before", async () => {
    const h = await setup([V1_6_1, V1_6_0], "2026-11-26T00:00:00Z");
    h.rule({ repository: REPO });
    await h.tick();
    expect(h.served()).toEqual([]);
    h.github.releases = [V1_7_0, V1_6_1, V1_6_0];
    await h.tick();
    const told = h.served();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(
      `Release v1.7.0 of ${REPO} published at 2026-11-27T17:01:43Z. https://github.com/${REPO}/releases/tag/v1.7.0`,
    );
    expect(told[0]).not.toContain("v1.6.1");
  });

  it("with an at-least version, tells a release already out on its next look", async () => {
    const h = await setup([V1_7_0, V1_6_1, V1_6_0], "2026-11-28T00:00:00Z");
    h.rule({ repository: REPO, at_least: "1.7.0" });
    // The first look finds the rule's place; the next tells what is already out.
    await h.tick();
    await h.tick();
    const told = h.served();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("Release v1.7.0");
    expect(told[0]).not.toContain("v1.6.1");
  });

  it("with an at-least version not out yet, waits for it and leaves out drafts and older releases", async () => {
    const h = await setup([V1_6_1, V1_6_0], "2026-11-26T00:00:00Z");
    h.rule({ repository: REPO, at_least: "v1.7.0" });
    await h.tick();
    expect(h.served()).toEqual([]);
    const draft = release(460000000, "v1.7.0", "2026-11-27T16:00:00Z", null, { draft: true });
    const patch = release(459000000, "v1.6.2", "2026-11-26T09:00:00Z", "2026-11-26T09:10:00Z");
    h.github.releases = [draft, patch, V1_6_1, V1_6_0];
    await h.tick();
    expect(h.served()).toEqual([]);
    h.github.releases = [V1_7_0, patch, V1_6_1, V1_6_0];
    await h.tick();
    const told = h.served();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("Release v1.7.0");
  });
});
