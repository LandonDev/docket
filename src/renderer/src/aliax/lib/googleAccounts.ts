import { useCallback, useEffect, useRef, useState } from "react";
import type { AntigravityAccountsResult, AntigravityAccountView } from "@shared/contract-antigravity";
import { useEnvironmentStatuses, useEnvironments } from "@renderer/lib/connection";
import { capsMay } from "@renderer/lib/linkMayCore";
import { hostRequest } from "@renderer/surfaces/settings/parts/hostRpc";

/** One computer's Antigravity accounts, as the Accounts page draws them. */
export interface GoogleHost {
  environmentId: string;
  name: string;
  accounts: AntigravityAccountView[];
  /** This window's key there may sign in and out (both are admin). */
  may: boolean;
}

/**
 * Every linked computer where agy is installed, with its Google accounts (`antigravity.accounts`), read again when a
 * link opens or `refresh` is called. A computer that does not answer (an older Docket, a dropped link) is left out.
 * `null` until the first read settles.
 */
export function useGoogleAccounts(): { hosts: GoogleHost[] | null; refresh: () => void } {
  const environments = useEnvironments();
  const statuses = useEnvironmentStatuses();
  const [read, setRead] = useState<Map<string, AntigravityAccountsResult> | null>(null);
  const [round, setRound] = useState(0);
  const latest = useRef(0);
  // The open links, by value: a status push that changes nothing else reads nothing.
  const openKey = environments
    .filter((e) => statuses.get(e.id)?.transport === "open")
    .map((e) => e.id)
    .join(" ");

  useEffect(() => {
    const n = ++latest.current;
    void Promise.all(
      (openKey ? openKey.split(" ") : []).map((id) =>
        hostRequest<AntigravityAccountsResult>(id, "antigravity.accounts").then(
          (r) => [id, r] as const,
          () => null,
        ),
      ),
    ).then((answers) => {
      if (n === latest.current) setRead(new Map(answers.filter((a) => a !== null)));
    });
  }, [openKey, round]);

  const refresh = useCallback(() => setRound((r) => r + 1), []);
  const hosts =
    read === null
      ? null
      : environments.flatMap((e) => {
          const r = read.get(e.id);
          return r?.installed ? [{ environmentId: e.id, name: e.name, accounts: r.accounts, may: capsMay(statuses.get(e.id)?.lastHello, "antigravity.signIn.start") }] : [];
        });
  return { hosts, refresh };
}

/** The Name field's first value: "Google", then "Google 2", … past every name in use. */
export function nextGoogleLabel(labels: readonly string[]): string {
  const taken = new Set(labels.map((l) => l.trim().toLowerCase()));
  if (!taken.has("google")) return "Google";
  let n = 2;
  while (taken.has(`google ${n}`)) n++;
  return `Google ${n}`;
}
