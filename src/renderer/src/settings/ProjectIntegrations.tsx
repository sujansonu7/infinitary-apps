import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationsView } from "@shared/integrations";
import { useEffect, useState } from "react";
import { useShellStore } from "../app/store";
import { waitsForUpdate } from "../devices/viewWords";
import { projectIntegrationNames } from "./projectIntegrationsWords";
import { SettingRow } from "./settingRows";

/**
 * The integrations view (`inf:integrations`), read once and followed as it
 * changes; null until read, or where it cannot be read.
 */
export function useIntegrationsView(): IntegrationsView | null {
  const [view, setView] = useState<IntegrationsView | null>(null);
  const waits = useShellStore((s) => waitsForUpdate(s.thisMac));
  useEffect(() => {
    let live = true;
    if (!waits)
      window.infinitary.integrations
        .list()
        .then((next) => live && setView(next))
        .catch(() => {});
    const off = window.infinitary.integrations.onChange((next) => setView(next));
    return () => {
      live = false;
      off();
    };
  }, [waits]);
  return view;
}

/**
 * The project's Integrations row (docs/integrations.md, "Use on"), read
 * only, under its Accounts row: the connections this project's work may
 * reach. It shows only once any connection is limited to some projects;
 * until then every project reaches every connection. The setting itself
 * changes only from the connection's row in Settings → Integrations.
 */
export function ProjectIntegrations({ projectId }: { projectId: string }) {
  const view = useIntegrationsView();
  const allowed = view ? projectIntegrationNames(view.integrations, projectId) : undefined;
  if (!allowed) return null;
  return (
    <SettingRow
      id="project-integrations"
      title={m.settingsProjectsIntegrations()}
      description={m.settingsProjectsIntegrationsDescription()}
      detail={
        <div
          data-project-integrations=""
          style={{ fontSize: "var(--text-sm)", color: "var(--fg-1)", marginTop: 4 }}
        >
          {allowed.length > 0 ? formatList(allowed) : m.settingsProjectsIntegrationsNone()}
        </div>
      }
      control={null}
    />
  );
}
