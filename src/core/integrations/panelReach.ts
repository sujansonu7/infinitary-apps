import type { PanelIntegrationUse } from "@shared/personal/contracts";
import { undeclaredIntegrationMessage } from "@shared/personal/manifest";
import type { IntegrationAnswer, IntegrationCaller, IntegrationLook, PanelCaller } from "./binding";
import {
  IntegrationRefusal,
  isIntegrationAnswer,
  type PanelIntegrationsReach,
} from "./serviceTypes";
import type { IntegrationUseOn, UseOnRow as Row } from "./useOnReach";

/**
 * A panel's reach (docs/integrations.md, "Panels"), for
 * `IntegrationsService`, which stays the one door: the connections a
 * panel's manifest names, with only the actions and events it names, and
 * why it may not reach one. Every answer is the service's own, through
 * `PanelReachHost`.
 */

/** What a panel's reach reads from the service. */
export type PanelReachHost = {
  rows: () => Row[];
  find: (name: string) => Row | IntegrationAnswer;
  rowName: (row: Row) => string;
  useOn: IntegrationUseOn;
  /** A row as a list names it (`IntegrationsService.roster`). */
  entry: (row: Row) => Record<string, unknown>;
  show: (name: string) => Record<string, unknown> | IntegrationAnswer;
  call: (
    caller: IntegrationCaller,
    name: string,
    action: string,
    input: unknown,
  ) => Promise<IntegrationAnswer>;
  look: (
    id: string,
    event: string,
    cursor: string | null,
    connection: string,
    reader: IntegrationCaller,
  ) => Promise<IntegrationLook>;
  redact: (text: string) => string;
};

/**
 * The entry of a panel's manifest that names this row: the connection it
 * names by name, id or reference is the row's (docs/integrations.md,
 * "Names"), so a rename in Settings never strands it.
 */
export function panelUse(
  host: PanelReachHost,
  panel: PanelCaller,
  row: Row,
): PanelIntegrationUse | undefined {
  return panel.uses.find((use) => {
    const named = host.find(use.integration);
    return "connection" in named && named.connection.id === row.connection.id;
  });
}

/**
 * Why a panel may not reach this row, action or event: its manifest names
 * neither. Undefined when it does. One wording, the lint's too.
 */
export function panelRefusal(
  host: PanelReachHost,
  panel: PanelCaller,
  row: Row,
  what?: { action: string } | { event: string },
): IntegrationAnswer | undefined {
  const use = panelUse(host, panel, row);
  const name = host.rowName(row);
  if (!use) return { text: undeclaredIntegrationMessage(name), refused: "refused" };
  if (what && "action" in what && !use.actions?.includes(what.action))
    return { text: undeclaredIntegrationMessage(name, what), refused: "refused" };
  if (what && "event" in what && !use.events?.includes(what.event))
    return { text: undeclaredIntegrationMessage(name, what), refused: "refused" };
  return undefined;
}

/**
 * One panel's reach: the connections its manifest names, with only the
 * actions and events it names, the same answers every caller gets, and its
 * calls under each action's own rule.
 */
export function panelReach(host: PanelReachHost, panel: PanelCaller): PanelIntegrationsReach {
  const caller: IntegrationCaller = { kind: "panel", panel };
  const narrowed = (row: Row) => {
    const use = panelUse(host, panel, row);
    return use
      ? { actions: new Set(use.actions ?? []), events: new Set(use.events ?? []) }
      : undefined;
  };
  return {
    list: () =>
      host.rows().flatMap((row) => {
        const use = narrowed(row);
        if (!use || !host.useOn.reaches(row, caller)) return [];
        const entry = host.entry(row);
        return [
          {
            ...entry,
            actions: (entry.actions as { name: string }[]).filter((action) =>
              use.actions.has(action.name),
            ),
            ...(entry.events
              ? { events: (entry.events as string[]).filter((event) => use.events.has(event)) }
              : {}),
          },
        ];
      }),
    show: (name) => {
      const row = host.find(name);
      if (!("connection" in row)) return row;
      const unnamed = panelRefusal(host, panel, row);
      if (unnamed) return unnamed;
      const away = host.useOn.refusal(row, caller);
      if (away) return away;
      const use = narrowed(row);
      const shown = host.show(name);
      if (isIntegrationAnswer(shown) || !use) return shown;
      const { keys: _keys, ...rest } = shown;
      return {
        ...rest,
        actions: (shown.actions as { name: string }[]).filter((action) =>
          use.actions.has(action.name),
        ),
        ...(shown.events
          ? {
              events: (shown.events as { name: string; listen?: string }[])
                .filter((event) => use.events.has(event.name))
                .map(({ listen: _listen, ...event }) => event),
            }
          : {}),
      };
    },
    call: (name, action, input) => host.call(caller, name, action, input),
    look: async (name, event, cursor) => {
      const row = host.find(name);
      if (!("connection" in row)) return row;
      const unnamed = panelRefusal(host, panel, row, { event });
      if (unnamed) return unnamed;
      const read = (failure: string | null) =>
        panel.reads?.(
          {
            kind: "event",
            integration: row.connection.id,
            place: host.rowName(row),
            event,
          },
          failure,
          (row.connection.events?.find((spec) => spec.name === event)?.every ?? 0) * 60_000,
        );
      try {
        const look = await host.look(row.connection.id, event, cursor, row.ref, caller);
        read(null);
        return look;
      } catch (error) {
        // The app's own refusal - paused, removed, no such event, Use on - is no failed read.
        if (!(error instanceof IntegrationRefusal))
          read(host.redact(error instanceof Error ? error.message : String(error)));
        return {
          text: host.redact(error instanceof Error ? error.message : String(error)),
          refused: "refused",
        };
      }
    },
    every: (name, event) => {
      const row = host.find(name);
      if (!("connection" in row) || panelRefusal(host, panel, row, { event })) return undefined;
      if (!host.useOn.reaches(row, caller)) return undefined;
      return row.connection.events?.find((spec) => spec.name === event)?.every;
    },
  };
}
