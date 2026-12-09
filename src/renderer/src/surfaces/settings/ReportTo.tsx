import { useCallback } from "react";
import { Button } from "../../components/ui/button";
import { threadPlace } from "../../lib/forward";
import { useLinkMay } from "../../lib/linkMay";
import { openSendToThread } from "../../lib/sendToThreadPort";
import { useSessionMetasDerived } from "../../lib/tcserver/metaSelect";
import type { SessionMeta } from "../../lib/tcserver/types";
import { homeNote } from "../../lib/settingsHome";
import { useThreadDefaults, useThreadDefaultsStale } from "../../lib/tcserver/workspaces";
import { SettingRow, SettingSection } from "./parts/SettingRow";

const sameTarget = (a: SessionMeta | null, b: SessionMeta | null): boolean => a?.id === b?.id && a?.title === b?.title && a?.archived === b?.archived;

/**
 * New threads → Report to Docket: the master that takes a message sent as a
 * report (docs/agents/send-to-thread.md). The pick rides the one set of
 * thread defaults (`reportTo`), so every computer and the phone share it;
 * Change… opens the picker over the masters. While none is picked, or the
 * picked thread is archived, gone or no longer a master, the row says the
 * first report asks. A
 * key that may not change the set reads the name alone. While the set's home is out of reach, or the set is shown
 * as last read, the button is held as every control above it is: the page's line says why. The section draws
 * nothing until the set is read: Start with, above it, holds the page's
 * bones and says a failed read once.
 */
export function ReportToSection({ environmentId }: { environmentId: string }) {
  const scope = useThreadDefaults(environmentId, null);
  const may = useLinkMay(environmentId, "defaults.set", { workspaceId: null, defaults: null });
  // As ThreadDefaultsDialog holds the set's own controls: its home offline, or a refresh failed over a held answer.
  const stale = useThreadDefaultsStale(environmentId, null);
  const to = scope?.defaults.reportTo?.sessionId ?? null;
  const target = useSessionMetasDerived(
    useCallback((metas: SessionMeta[]) => metas.find((meta) => meta.id === to && meta.isMaster && !meta.archived) ?? null, [to]),
    sameTarget,
  );
  if (!scope) return null;
  const where = target ? threadPlace(target) : null;
  return (
    <SettingSection of="defaults.reportTo">
      <SettingRow id="defaults.reportTo" description={target ? [target.title, where].filter(Boolean).join(", ") : "Asked the first time you report a message"}>
        {may ? (
          <Button variant="ghost" size="sm" disabled={homeNote(scope.home).blocked || stale !== null} onClick={() => openSendToThread({ kind: "target" })}>
            {target ? "Change…" : "Choose…"}
          </Button>
        ) : null}
      </SettingRow>
    </SettingSection>
  );
}
