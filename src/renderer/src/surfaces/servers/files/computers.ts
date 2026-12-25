import { useMemo } from "react";
import { invokeOn } from "../../../lib/native";
import { isWebMode } from "../../../lib/nativeWeb";
import { LOCAL_ENVIRONMENT_ID, useEnvironmentStatuses, useEnvironments } from "../../../lib/connection";
import { nameInLine } from "../../../lib/hostWords";
import type { Computer } from "./desk";
import { computerFiles } from "./ends";

/** The computers whose files this window can show: its own, and each one it holds a link to. */
export function useComputers(): readonly Computer[] {
  const environments = useEnvironments();
  const statuses = useEnvironmentStatuses();
  // a link's id is the computer's own, but for the window's: its host says what the service calls it
  const known = environments.map((e) => `${e.id}\n${e.name}\n${e.id === LOCAL_ENVIRONMENT_ID || e.id === "web" ? (statuses.get(e.id)?.lastHello?.environmentId ?? "") : e.id}`).join("\0");
  return useMemo(
    () =>
      known
        .split("\0")
        .filter(Boolean)
        .map((row): Computer => {
          const [link, name, env] = row.split("\n") as [string, string, string];
          return { files: computerFiles((command, args) => invokeOn(link, command, args), { link, env: env || null, name: nameInLine(name) }), label: name, here: link === LOCAL_ENVIRONMENT_ID && !isWebMode() };
        }),
    [known],
  );
}
