import { isServerIntegration } from "./forgeKinds";
import { inLanguage } from "./i18n/current.ts";
import { formatList } from "./i18n/format.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import type { IntegrationKind } from "./integrations";

/**
 * Use on for integration connections (docs/integrations.md, "Use on"): the
 * same setting and rule an account has (`accountUseOn.ts`, `usedOn`),
 * applied where `IntegrationsService` answers a caller. A task's work
 * reaches a connection on All projects or one that lists its project; the
 * first mate's own calls and a panel belong to no project, so they reach
 * only a connection on All projects.
 *
 * The words here are served to the first mate's and a crewmate's model,
 * and to a panel's code as the app's own refusal, so they stay English
 * whatever the app speaks (docs/i18n.md, "What stays English"). Each
 * refusal says what passes and that only the captain changes it.
 */

/**
 * Whether a connection of `kind` takes Use on: every kind but those where
 * projects live (GitHub and each server kind), whose sign-in git reaches
 * from any project, so a limit on the row would not hold, and the inbox,
 * the app's own, which has no menu in Settings to limit it from and so
 * stays on All projects.
 */
export function takesUseOn(kind: IntegrationKind): boolean {
  return kind !== "github" && kind !== "inbox" && !isServerIntegration(kind);
}

/** English list words, whatever language the process speaks. */
function englishList(items: readonly string[]): string {
  return inLanguage(SOURCE_LANGUAGE, () => formatList(items));
}

// i18n-exempt: served only to a model.
const WHO_CHANGES = "Only the captain changes that, with Use on in Settings → Integrations.";

/**
 * A task's call, show or row asked ahead on `name`, which its project
 * leaves out: `project` is that project's name, when the host knows it,
 * and `reachable` names each connection the project may use.
 */
export function useOnTaskRefusal(input: {
  name: string;
  project?: string;
  reachable: readonly string[];
}): string {
  const project = input.project ? ` (${input.project})` : "";
  const passes =
    input.reachable.length > 0
      ? // i18n-exempt: served only to a model.
        `Connections this project may use: ${input.reachable.join(", ")}.`
      : // i18n-exempt: served only to a model.
        "No connection is used on this project.";
  // i18n-exempt: served only to a model.
  return `${input.name} is not used on this task's project${project}. ${passes} ${WHO_CHANGES}`;
}

/**
 * The first mate's own call or show on `name`, a connection limited to the
 * projects whose keys are `usedOn`: its calls belong to no project, so it
 * sends that work to a task in one of them.
 */
export function useOnFirstMateRefusal(input: { name: string; usedOn: readonly string[] }): string {
  if (input.usedOn.length === 0)
    // i18n-exempt: served only to a model.
    return `${input.name} is used on no project there is now, and your own calls belong to no project. ${WHO_CHANGES}`;
  const through =
    input.usedOn.length === 1
      ? // i18n-exempt: served only to a model.
        "a task in that project"
      : // i18n-exempt: served only to a model.
        "a task in one of those projects";
  // i18n-exempt: served only to a model.
  return `${input.name} is used only on ${englishList(input.usedOn)}. Your own calls belong to no project: reach it through ${through}. ${WHO_CHANGES}`;
}

/** A panel's call, show or look on `name`, a connection limited to some projects. */
export function useOnPanelRefusal(name: string): string {
  // i18n-exempt: the app's own refusal to a panel's code, as a crewmate's is served.
  return `${name} is used only on some projects, and a panel belongs to no project, so it reaches only connections on All projects; only the captain changes that, with Use on in Settings → Integrations.`;
}

/**
 * A hold's, a start gate's or a put-off's rule on `event` from `name`,
 * which would wait without looking because the connection is used only on
 * the projects whose keys are `usedOn` (`Scheduler.refusedByUseOn`):
 * `project` is its task's project, `null` when the task has none, with its
 * name when the host knows it.
 */
export function useOnRuleRefusal(input: {
  name: string;
  event: string;
  usedOn: readonly string[];
  project: { name?: string } | null;
}): string {
  const whose =
    input.project === null
      ? // i18n-exempt: served only to a model.
        "work in no project"
      : // i18n-exempt: served only to a model.
        `this task's project${input.project.name ? ` (${input.project.name})` : ""}`;
  // i18n-exempt: served only to a model.
  return `${input.name} is ${useOnRosterFact(input.usedOn)}, not on ${whose}, so nothing would watch for ${input.event} from it. ${WHO_CHANGES}`;
}

/**
 * The fact the first mate's roster line carries for a limited connection,
 * by the keys of the projects it is used on, so it sends that work to a
 * task there.
 */
export function useOnRosterFact(usedOn: readonly string[]): string {
  // i18n-exempt: served only to a model.
  if (usedOn.length === 0) return "used on no project there is now";
  // i18n-exempt: served only to a model.
  return `used only on ${usedOn.join(", ")}`;
}
