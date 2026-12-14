import { usedOn } from "@shared/accountUseOn";
import type { AutomationRule } from "@shared/automation";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationsView, IntegrationView } from "@shared/integrations";
import { takesUseOn } from "@shared/integrationUseOn";

/**
 * Use on for integration connections (docs/integrations.md, "Use on"), as
 * Settings words it: the connections a project's work may reach, and why an
 * event automation left out by one waits. Pure, so the computer and the
 * phone (`phonePages.ts`) say the same.
 */

type UseOnRow = Pick<IntegrationView, "kind" | "name" | "paused" | "useOn">;

/**
 * The connections a project's work may reach, named as Settings →
 * Integrations names them. Only the rows that take Use on count: a row
 * where projects live is no wall, so it is never listed as limited. A
 * paused row reaches nobody, so it is left out, as a turned-off account is
 * from the Accounts row. Undefined while no connection is limited, when
 * every project reaches every connection and the row is not shown.
 */
export function projectIntegrationNames(
  rows: readonly UseOnRow[],
  projectId: string,
): string[] | undefined {
  const limitable = rows.filter((row) => takesUseOn(row.kind));
  if (!limitable.some((row) => row.useOn !== undefined)) return undefined;
  return limitable
    .filter((row) => !row.paused && usedOn(row.useOn, projectId))
    .map((row) => row.name);
}

/**
 * An event automation's When while its connection's Use on leaves its
 * project out: it waits without looking until Use on or its project
 * changes. Its project is the one the scheduler looks on, a hold's, a start
 * gate's or a put-off's its task's (`useOnProjectId`). An automation with
 * no project reaches only a connection on All projects, and says so.
 * Undefined when it is not left out, or the connection is not read.
 */
export function automationUseOnWhen(
  rule: Pick<AutomationRule, "spec" | "projectId" | "useOnProjectId">,
  view: IntegrationsView | null,
): string | undefined {
  const spec = rule.spec;
  if (spec.kind !== "event") return undefined;
  const integration = view?.integrations.find((one) => one.id === spec.integration);
  if (!integration || !takesUseOn(integration.kind)) return undefined;
  const projectId =
    rule.useOnProjectId !== undefined ? rule.useOnProjectId : (rule.projectId ?? null);
  if (usedOn(integration.useOn, projectId)) return undefined;
  return projectId === null
    ? m.settingsAutomationUseOnWhenNoProject({ integration: integration.name })
    : m.settingsAutomationUseOnWhen({ integration: integration.name });
}

/**
 * What a row's Use on tag says on rest while what was saved for it could
 * not be read: the view sends an empty `useOn` only then, since a save
 * refuses an empty list (`src/shared/integrations.ts`). Undefined
 * otherwise, when the tag names the projects.
 */
export function integrationUseOnUnread(useOn: readonly string[] | undefined): string | undefined {
  return useOn?.length === 0 ? m.settingsIntegrationsUseOnUnread() : undefined;
}
