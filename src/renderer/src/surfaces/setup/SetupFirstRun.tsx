import { useEffect, useRef, useState } from "react";
import type { SetupState } from "@server/shared/contract-devices";
import { registry, LOCAL_ENVIRONMENT_ID } from "../../lib/connection";
import { onDevicesPush, readSetupState, takeLaunchLink } from "../../lib/devicesClient";
import { isWebMode } from "../../lib/nativeWeb";
import { useWorkspaceCatalog } from "../../lib/tcserver/workspaces";
import { useAccounts } from "../../stores/accounts";
import { setupChunk } from "../chunks";
import { allDone } from "../settings/hosts/computersText";
import { probeDoctor } from "../../lib/tcserver/catalog";
import { setupWanted, SETUP_OFFERED_KEY } from "./setupFlow";

const UseSetupLinkDialog = setupChunk.surface("UseSetupLinkDialog");

const offered = (): boolean => {
  try {
    return localStorage.getItem(SETUP_OFFERED_KEY) === "1";
  } catch {
    return false;
  }
};

/**
 * The first screen of a fresh install (no saved hosts, no workspaces, no
 * accounts): Paste the setup link, once; and a setup under way opens
 * on its checklist at every launch until it is done or he left it. Decided once a launch, from
 * the three counts and `devices.setup.state`.
 */
export function SetupFirstRun() {
  const catalog = useWorkspaceCatalog();
  const accounts = useAccounts(LOCAL_ENVIRONMENT_ID);
  const [saved, setSaved] = useState<number | null>(null);
  // This launch made a copied install its own (doctor.get's `startFresh`): the setup screen opens whatever the counts say.
  const [startedFresh, setStartedFresh] = useState(false);
  const [under, setUnder] = useState<SetupState | null | undefined>(undefined);
  const [open, setOpen] = useState<null | { steps: SetupState | null; paste?: { link?: string; error?: string } }>(null);
  const decided = useRef(false);
  const web = isWebMode();

  useEffect(() => {
    if (web) return;
    void registry
      .primary()
      .request<unknown[]>("remote.environments.list")
      .then((list) => setSaved(list.length), () => setSaved(null));
    // A host from before the setup link answers an error: no setup is under way there.
    void readSetupState().then(setUnder, () => setUnder(null));
    void probeDoctor(LOCAL_ENVIRONMENT_ID).then(
      (doctor) => setStartedFresh(!!(doctor as { startFresh?: unknown }).startFresh),
      () => {},
    );
  }, [web]);

  // Docket opened with a setup link (the installers' --setup-link, a docket://setup press): the dialog opens on it,
  // at launch and whenever another arrives; a linked computer's refusal stands as the field's error.
  useEffect(() => {
    if (web) return;
    const take = (): void =>
      void takeLaunchLink().then(
        ({ launch }) => {
          if (!launch) return;
          decided.current = true;
          setOpen({ steps: null, paste: "link" in launch ? { link: launch.link } : { error: launch.refused } });
        },
        () => {},
      );
    take();
    return onDevicesPush({ launch: take });
  }, [web]);

  const profiles = accounts.loaded ? Object.values(accounts.snapshot.providers).reduce((n, p) => n + p.profiles.length, 0) : null;
  useEffect(() => {
    if (web || decided.current || open || under === undefined) return;
    // Under way and not left: past the link the checklist runs on to Ready for work, so its rows count too.
    if (under && !under.leftAt && !under.done && !(allDone(under.steps) && !under.rows)) {
      decided.current = true;
      setOpen({ steps: under });
      return;
    }
    if (offered()) {
      decided.current = true;
      return;
    }
    if (setupWanted({ startedFresh, savedHosts: saved, workspaces: catalog.loaded ? catalog.workspaces.length : null, accounts: profiles })) {
      decided.current = true;
      setOpen({ steps: null });
    }
  }, [web, open, under, saved, startedFresh, catalog.loaded, catalog.workspaces.length, profiles]);

  if (!open) return null;
  return (
    <UseSetupLinkDialog
      // A second link remounts the dialog on it.
      key={open.paste?.link ?? open.paste?.error ?? "first"}
      first={!open.steps}
      phase={open.steps ? { at: "steps", state: open.steps } : { at: "paste", ...open.paste }}
      onClose={() => {
        try {
          localStorage.setItem(SETUP_OFFERED_KEY, "1");
        } catch {
          // private mode
        }
        setOpen(null);
      }}
    />
  );
}
