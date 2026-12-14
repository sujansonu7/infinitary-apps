import { automationRuleSchema } from "@shared/automation";
import * as m from "@shared/i18n/messages.generated";
import {
  type IntegrationsView,
  type IntegrationView,
  integrationViewSchema,
} from "@shared/integrations";
import { describe, expect, it } from "vitest";
import {
  automationUseOnWhen,
  integrationUseOnUnread,
  projectIntegrationNames,
} from "./projectIntegrationsWords";

/**
 * Use on for integration connections, as Settings words it
 * (docs/integrations.md, "Use on"): a project's Integrations row names what
 * its work may reach, and an event automation its connection leaves out
 * says why it waits. Fixture: rows as the integrations view sends them,
 * parsed by the published schema.
 */

const row = (id: string, kind: string, name: string, extra: object = {}): IntegrationView =>
  integrationViewSchema.parse({
    id,
    kind,
    name,
    account: null,
    health: "ok",
    paused: false,
    actions: [],
    ...extra,
  });

const GITHUB = row("github", "github", "GitHub");
const GOOGLE = row("google", "google", "Google");
const WORK = row("mcp-work-slack", "mcp", "Work Slack", { useOn: ["proj-acme"] });
const HOME = row("mcp-home-slack", "mcp", "Personal Slack", { useOn: ["proj-blog"] });

describe("a project's Integrations row", () => {
  it("is not shown while no connection is limited", () => {
    expect(projectIntegrationNames([GITHUB, GOOGLE], "proj-acme")).toBeUndefined();
  });

  it("names only the connections the project reaches", () => {
    expect(projectIntegrationNames([GITHUB, GOOGLE, WORK, HOME], "proj-acme")).toEqual([
      "Google",
      "Work Slack",
    ]);
    expect(projectIntegrationNames([GITHUB, GOOGLE, WORK, HOME], "proj-blog")).toEqual([
      "Google",
      "Personal Slack",
    ]);
  });

  it("never lists a row where projects live, and leaves a paused one out", () => {
    const limitedGithub = { ...GITHUB, useOn: ["proj-acme"] };
    expect(projectIntegrationNames([limitedGithub, GOOGLE], "proj-acme")).toBeUndefined();
    expect(projectIntegrationNames([GITHUB, { ...WORK, paused: true }], "proj-acme")).toEqual([]);
  });

  it("is empty when the project reaches none", () => {
    expect(projectIntegrationNames([WORK, HOME], "proj-other")).toEqual([]);
  });
});

const view = (...integrations: IntegrationView[]): IntegrationsView => ({
  integrations,
  addable: [],
});

const rule = (integration: string, projectId?: string) =>
  automationRuleSchema.parse({
    id: "rule_messages",
    state: "enabled",
    spec: { kind: "event", integration, event: "message" },
    prompt: "Sum up the new messages: {{events}}",
    ...(projectId ? { projectId } : {}),
    revision: 1,
    nextFire: null,
    lastFired: null,
    captainRequested: true,
  });

describe("an event automation its connection's Use on leaves out", () => {
  it("says it waits, naming the connection, when its project is not listed", () => {
    expect(automationUseOnWhen(rule(WORK.id, "proj-blog"), view(WORK))).toBe(
      m.settingsAutomationUseOnWhen({ integration: "Work Slack" }),
    );
  });

  it("waits with no project, which reaches only All projects, and says so", () => {
    expect(automationUseOnWhen(rule(WORK.id), view(WORK))).toBe(
      m.settingsAutomationUseOnWhenNoProject({ integration: "Work Slack" }),
    );
    expect(m.settingsAutomationUseOnWhenNoProject({ integration: "Work Slack" })).not.toBe(
      m.settingsAutomationUseOnWhen({ integration: "Work Slack" }),
    );
    expect(automationUseOnWhen(rule(GOOGLE.id), view(GOOGLE))).toBeUndefined();
  });

  it("reads a hold's, a start gate's or a put-off's project as the one it looks on, its task's", () => {
    const hold = (useOnProjectId: string | null) =>
      automationRuleSchema.parse({ ...rule(WORK.id), useOnProjectId });
    expect(automationUseOnWhen(hold("proj-acme"), view(WORK))).toBeUndefined();
    expect(automationUseOnWhen(hold("proj-blog"), view(WORK))).toBe(
      m.settingsAutomationUseOnWhen({ integration: "Work Slack" }),
    );
    // Its task's project, not the rule's own, decides.
    const owned = automationRuleSchema.parse({
      ...rule(WORK.id, "proj-blog"),
      useOnProjectId: null,
    });
    expect(automationUseOnWhen(owned, view(WORK))).toBe(
      m.settingsAutomationUseOnWhenNoProject({ integration: "Work Slack" }),
    );
  });

  it("says nothing when its project is listed, or the connections are not read", () => {
    expect(automationUseOnWhen(rule(WORK.id, "proj-acme"), view(WORK))).toBeUndefined();
    expect(automationUseOnWhen(rule(WORK.id, "proj-blog"), null)).toBeUndefined();
  });
});

describe("a row's Use on tag", () => {
  it("says on rest that its saved Use on could not be read, only when the view sends it used on none", () => {
    expect(integrationUseOnUnread([])).toBe(m.settingsIntegrationsUseOnUnread());
    expect(integrationUseOnUnread(["proj-acme"])).toBeUndefined();
    expect(integrationUseOnUnread(undefined)).toBeUndefined();
  });
});
