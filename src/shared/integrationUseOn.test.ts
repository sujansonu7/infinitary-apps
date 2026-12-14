import { describe, expect, it } from "vitest";
import { SERVER_INTEGRATION_KINDS } from "./forgeKinds";
import { inLanguage } from "./i18n/current.ts";
import { integrationKindSchema } from "./integrations";
import {
  takesUseOn,
  useOnFirstMateRefusal,
  useOnPanelRefusal,
  useOnRosterFact,
  useOnRuleRefusal,
  useOnTaskRefusal,
} from "./integrationUseOn";

// docs/integrations.md, "Use on": a connection takes Use on unless projects
// live there or it is the app's own inbox, and each refusal names what
// passes and who changes it.
describe("takesUseOn", () => {
  it("leaves out GitHub, every server kind and the inbox, and takes every other kind", () => {
    expect(takesUseOn("github")).toBe(false);
    for (const kind of SERVER_INTEGRATION_KINDS) expect(takesUseOn(kind)).toBe(false);
    expect(takesUseOn("inbox")).toBe(false);
    expect(takesUseOn("google")).toBe(true);
    expect(takesUseOn("mcp")).toBe(true);
    expect(integrationKindSchema.options.filter((kind) => !takesUseOn(kind)).sort()).toEqual(
      ["github", "inbox", ...SERVER_INTEGRATION_KINDS].sort(),
    );
  });
});

describe("the served Use on words", () => {
  it("tells a task its project and the connections it may use", () => {
    expect(
      useOnTaskRefusal({
        name: "Work Slack",
        project: "Blog",
        reachable: ["Personal Slack", "Notes"],
      }),
    ).toBe(
      "Work Slack is not used on this task's project (Blog). Connections this project may use: Personal Slack, Notes. Only the captain changes that, with Use on in Settings → Integrations.",
    );
    expect(useOnTaskRefusal({ name: "Work Slack", reachable: [] })).toBe(
      "Work Slack is not used on this task's project. No connection is used on this project. Only the captain changes that, with Use on in Settings → Integrations.",
    );
  });

  it("tells the first mate where the connection is used, in English whatever the app speaks", () => {
    const words = useOnFirstMateRefusal({ name: "Work Slack", usedOn: ["ACME", "API"] });
    expect(words).toBe(
      "Work Slack is used only on ACME and API. Your own calls belong to no project: reach it through a task in one of those projects. Only the captain changes that, with Use on in Settings → Integrations.",
    );
    expect(
      inLanguage("de", () =>
        useOnFirstMateRefusal({ name: "Work Slack", usedOn: ["ACME", "API"] }),
      ),
    ).toBe(words);
    expect(useOnFirstMateRefusal({ name: "Work Slack", usedOn: ["ACME"] })).toContain(
      "reach it through a task in that project.",
    );
    expect(useOnFirstMateRefusal({ name: "Work Slack", usedOn: [] })).toBe(
      "Work Slack is used on no project there is now, and your own calls belong to no project. Only the captain changes that, with Use on in Settings → Integrations.",
    );
  });

  it("tells a panel it reaches only connections on All projects", () => {
    expect(useOnPanelRefusal("Work Slack")).toBe(
      "Work Slack is used only on some projects, and a panel belongs to no project, so it reaches only connections on All projects; only the captain changes that, with Use on in Settings → Integrations.",
    );
  });

  it("tells a task why a hold, a start gate or a put-off on a limited connection would not watch", () => {
    expect(
      useOnRuleRefusal({
        name: "Work Slack",
        event: "message",
        usedOn: ["ACME", "API"],
        project: { name: "Blog" },
      }),
    ).toBe(
      "Work Slack is used only on ACME, API, not on this task's project (Blog), so nothing would watch for message from it. Only the captain changes that, with Use on in Settings → Integrations.",
    );
    expect(
      useOnRuleRefusal({ name: "Work Slack", event: "message", usedOn: ["ACME"], project: {} }),
    ).toContain("not on this task's project, so");
    expect(
      useOnRuleRefusal({ name: "Work Slack", event: "message", usedOn: [], project: null }),
    ).toBe(
      "Work Slack is used on no project there is now, not on work in no project, so nothing would watch for message from it. Only the captain changes that, with Use on in Settings → Integrations.",
    );
  });

  it("words the roster's fact by project keys", () => {
    expect(useOnRosterFact(["ACME", "API"])).toBe("used only on ACME, API");
    expect(useOnRosterFact([])).toBe("used on no project there is now");
  });
});
