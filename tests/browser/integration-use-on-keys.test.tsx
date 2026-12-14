import * as m from "@shared/i18n/messages.generated";
import type { IntegrationsView, IntegrationView } from "@shared/integrations";
import type { ProjectView } from "@shared/tasks";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// docs/keyboard.md, "A new feature": a connection's Use on in Settings →
// Integrations works from the keyboard alone, as an account's does
// (tests/browser/use-on-panel-keys.test.tsx). The row's menu names it after
// Paused with what it is set to; choosing it opens the projects picker under
// the row with focus on its checked choice; Escape closes it unsaved with
// focus back on the menu button; a refused save stays open with its words;
// a saved one closes and the row shows its quiet tag. A row where projects
// live, GitHub's, has no Use on (docs/integrations.md, "Use on").

const project = (id: string, name: string, key: string): ProjectView => ({
  id,
  key,
  name,
  repo: null,
  archived: false,
  counts: { needsYou: 0, waitingOnYou: 0, open: 0, active: 0, doneRecent: 0 },
});
const PROJECTS = [project("proj-acme", "acme-api", "ACME"), project("proj-blog", "blog", "BLOG")];

const row = (id: string, kind: IntegrationView["kind"], name: string): IntegrationView => ({
  id,
  kind,
  name,
  account: null,
  health: "ok",
  paused: false,
  actions: [],
});
const GITHUB = row("github", "github", "GitHub");
const WORK = row("mcp-work-slack", "mcp", "Work Slack");
const REFUSAL = "Work Slack is no longer connected.";

test("a connection's Use on opens, closes, refuses and saves by keys, and GitHub's row has none", async () => {
  await openSize();
  const bridge = fakeBridge(freshHome());
  let view: IntegrationsView = { integrations: [GITHUB, WORK], addable: [] };
  let refuse = true;
  bridge.answer("inf:integrations:list", () => view);
  bridge.answer("inf:projects:list", PROJECTS);
  bridge.answer("inf:integrations:use-on", (id, projects) => {
    if (refuse) throw new Error(REFUSAL);
    view = {
      ...view,
      integrations: view.integrations.map((one) =>
        one.id === id ? { ...one, ...(projects ? { useOn: projects } : {}) } : one,
      ),
    };
    return view;
  });
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Integrations", exact: true }));

  const menuButton = (name: string) =>
    page.getByRole("button", { name: m.settingsIntegrationsActionsLabel({ name }), exact: true });
  const useOnItem = () =>
    page.getByRole("menuitem", { name: new RegExp(m.settingsSubscriptionsMenuUseOn()) });
  const picker = () => document.querySelector("[data-integration-use-on]");
  const radio = (label: string) =>
    [
      ...document.querySelectorAll<HTMLInputElement>(
        '[data-integration-use-on] input[type="radio"]',
      ),
    ].find((input) => input.parentElement?.textContent === label);
  const workMenu = () =>
    document.querySelector<HTMLElement>(
      '[data-integration-row="mcp-work-slack"] .fm-forges-menu button[aria-haspopup="menu"]',
    );

  // GitHub's row offers no Use on.
  await expect.element(menuButton("GitHub")).toBeVisible();
  ((await menuButton("GitHub").element()) as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("menu")).toBeVisible();
  expect(useOnItem().elements()).toEqual([]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);

  // Work Slack's item sits after Paused and says what it is set to.
  workMenu()?.focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(useOnItem()).toBeVisible();
  const items = page.getByRole("menu").element().querySelectorAll('[role^="menuitem"]');
  expect([...items].map((item) => item.textContent)).toEqual(
    expect.arrayContaining([expect.stringContaining(m.settingsSubscriptionsUseOnAll())]),
  );
  expect(items[1]?.textContent).toContain(m.settingsSubscriptionsMenuUseOn());

  // Choosing it opens the picker under the row, focus on All projects; Escape closes it unsaved.
  await userEvent.keyboard("{ArrowDown}{Enter}");
  await expect.poll(() => document.activeElement === radio(m.projectsPickerAll())).toBe(true);
  expect(picker()?.previousElementSibling?.getAttribute("data-integration-row")).toBe(
    "mcp-work-slack",
  );
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => picker()).toBeNull();
  expect(document.activeElement).toBe(workMenu());
  expect(bridge.requests("inf:integrations:use-on")).toEqual([]);

  // Selected projects, the first project, Save: refused, the picker stays with its words.
  await userEvent.keyboard("{Enter}");
  await expect.element(useOnItem()).toBeVisible();
  await userEvent.keyboard("{ArrowDown}{Enter}");
  await expect.poll(() => document.activeElement === radio(m.projectsPickerAll())).toBe(true);
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(() => radio(m.projectsPickerSelected())?.checked).toBe(true);
  await userEvent.keyboard("{Tab}{Tab}{Tab}{Tab}");
  expect(document.activeElement?.closest("[data-projects-picker-project]")?.textContent).toBe(
    "acme-apiACME",
  );
  await userEvent.keyboard(" ");
  await userEvent.keyboard("{Tab}{Tab}");
  expect(document.activeElement?.textContent).toContain(m.projectsPickerSave());
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => picker()?.textContent?.includes(REFUSAL)).toBe(true);
  expect(bridge.requests("inf:integrations:use-on")).toEqual([["mcp-work-slack", ["proj-acme"]]]);

  // Saved, it closes, focus goes back to the menu button, and the row shows its tag.
  refuse = false;
  document.querySelector<HTMLElement>("[data-projects-picker-save]")?.focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => picker()).toBeNull();
  expect(document.activeElement).toBe(workMenu());
  const tag = () =>
    document.querySelector<HTMLElement>(
      '[data-integration-row="mcp-work-slack"] [data-use-on-tag]',
    );
  await expect.poll(() => tag()?.textContent).toBe(m.settingsSubscriptionsUseOnCount({ count: 1 }));
  expect(tag()?.getAttribute("aria-label")).toBe(
    m.settingsSubscriptionsUseOnTagTitle({ projects: "acme-api" }),
  );
  expect(tag()?.tabIndex).toBe(0);
  expect(document.querySelector('[data-integration-row="github"] [data-use-on-tag]')).toBeNull();
});
