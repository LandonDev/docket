import { useEffect, useRef, useState } from "react";
import { SECTOR_DIRECTORY_FEATURE } from "@shared/capabilities";
import {
  accountOf,
  editSchema,
  receiptSchema,
  sameAccount,
  sectorErrors,
  snapshotSchema,
  validDirectory,
  type SectorAccount,
  type SectorEdit,
  type SectorError,
  type SectorResult,
  type SectorSnapshot,
} from "@shared/work/sectors";
import { registry, useEnvironmentStatus } from "../../../lib/connection";
import { capsMay } from "../../../lib/linkMay";

type State = "loading" | "legacy" | "ready" | "offline" | "denied" | "invalid";
type View = { state: State; data?: SectorSnapshot };

function pendingKey(host: string) {
  return "oneDocket.sectorEdit.v1." + host;
}

function pendingFor(host: string, account: SectorAccount) {
  let saved: string | null;
  try {
    saved = localStorage.getItem(pendingKey(host));
  } catch {
    return;
  }
  if (!saved) return;
  try {
    const parsed = editSchema.safeParse(JSON.parse(saved));
    if (parsed.success && sameAccount(account, parsed.data.account)) return parsed.data;
  } catch {
    /* A damaged request cannot be replayed. */
  }
  forgetPending(host);
}

function forgetPending(host: string) {
  try {
    localStorage.removeItem(pendingKey(host));
  } catch {
    /* No access to stored edits. */
  }
}

const denied = (code: SectorError) => code === "forbidden" || code === "unauthenticated";
const unsupported = (code: SectorError) => code === "unsupported-version" || code === "sector-version-required";
const errorCode = (err: unknown): SectorError => {
  const message = err instanceof Error ? err.message : "";
  if (/unknown method|method not found/i.test(message)) return "unsupported-version";
  return /forbidden|denied|unauthorized|work is off/i.test(message) ? "forbidden" : "unreachable";
};

export type Directory = ReturnType<typeof useSectors>;
export function useSectors(environmentId: string) {
  const { lastHello: hello, transport } = useEnvironmentStatus(environmentId);
  const supported = !!environmentId && hello?.features?.includes(SECTOR_DIRECTORY_FEATURE);
  const allowed = capsMay(hello, "work.lifeos.sectors");
  const admin = capsMay(hello, "work.lifeos.sectors.apply");
  const host = JSON.stringify([environmentId, hello?.environmentId, hello?.key?.id]);
  const [view, setView] = useState<View & { host: string }>({ state: "loading", host });
  const [pending, setPending] = useState<SectorEdit>();
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const retry = () => setRefresh((n) => n + 1);
  const epoch = useRef(0);
  const lock = useRef(false);
  const reread = useRef<() => Promise<void>>(async () => {});
  const current = useRef<SectorSnapshot | undefined>(undefined);
  const fallback: State | null =
    !allowed || transport === "unauthorized" ? "denied" : !supported ? "legacy" : transport !== "open" ? "offline" : null;
  const state = fallback ?? (host === view.host ? view.state : "loading");
  const data = state === "ready" ? view.data : undefined;

  useEffect(() => {
    let alive = true;
    let seq = 0;
    function clear(state: State) {
      ++seq;
      ++epoch.current;
      current.current = undefined;
      setPending(undefined);
      setBusy(false);
      lock.current = false;
      if (state === "denied") forgetPending(host);
      setView({ state, host });
    }
    if (fallback) {
      clear(fallback);
      return;
    }
    const link = registry.linkOf(environmentId);
    async function read() {
      const latest = ++seq;
      const started = epoch.current;
      let answer: SectorResult<SectorSnapshot>;
      try {
        answer = await link.request("work.lifeos.sectors", { version: 1 });
      } catch (err) {
        answer = { ok: false, code: errorCode(err) };
      }
      if (!alive || seq !== latest || started !== epoch.current) return;
      if (!answer?.ok) {
        const code = answer?.code;
        clear(unsupported(code) ? "legacy" : denied(code) ? "denied" : code === "unreachable" ? "offline" : "invalid");
        return;
      }
      const result = snapshotSchema.safeParse(answer.value);
      if (!result.success || !validDirectory(result.data)) return clear("invalid");
      const next = result.data;
      if (current.current && (!sameAccount(current.current, next) || (current.current.canManage && !next.canManage))) clear("denied");
      if (!next.canManage || !admin) forgetPending(host);
      current.current = next;
      setPending(next.canManage && admin ? pendingFor(host, next) : undefined);
      setView({ state: "ready", host, data: next });
    }
    reread.current = read;
    const off = link.onPush((push) => {
      if (push.push !== "work.lifeos") return;
      const session = push.status.lifeos;
      if (session.state !== "connected") {
        clear(session.state === "unreachable" || session.state === "connecting" ? "offline" : "denied");
        return;
      }
      if (current.current && current.current.ownerId !== session.ownerId) clear("denied");
      void read();
    });
    void read();
    return () => {
      alive = false;
      off();
    };
  }, [environmentId, host, hello, fallback, admin, refresh]);

  useEffect(() => {
    setBusy(false);
    return () => {
      ++epoch.current;
      current.current = undefined;
      lock.current = false;
    };
  }, [host, hello]);
  async function apply(edit: SectorEdit) {
    if (!data?.canManage || !admin || lock.current || !sameAccount(data, edit.account)) return;
    const attempt = epoch.current;
    const saved = pendingFor(host, data);
    if (saved && JSON.stringify(saved) !== JSON.stringify(editSchema.parse(edit))) {
      setPending(saved);
      return;
    }
    try {
      localStorage.setItem(pendingKey(host), JSON.stringify(edit));
    } catch {
      return { ok: false, code: "storage" } as const;
    }
    lock.current = true;
    setBusy(true);
    let answer: SectorResult<unknown>;
    try {
      answer = await registry.linkOf(environmentId).request("work.lifeos.sectors.apply", edit);
    } catch (err) {
      answer = { ok: false, code: errorCode(err) };
    }
    if (epoch.current !== attempt || !current.current || !sameAccount(current.current, edit.account)) return;
    const receipt = answer?.ok && receiptSchema.safeParse(answer.value);
    const code = !answer?.ok && sectorErrors.safeParse(answer?.code);
    const failure = code && code.success ? code.data : "unreachable";
    const valid = receipt && receipt.success && receipt.data.operationId === edit.operationId;
    if (!valid && failure === "unreachable") {
      lock.current = false;
      setBusy(false);
      setPending(edit);
      return { ok: false, code: failure } as const;
    }
    forgetPending(host);
    setPending(undefined);
    if (!valid && (denied(failure) || unsupported(failure))) {
      current.current = undefined;
      lock.current = false;
      setBusy(false);
      ++epoch.current;
      setView({ state: denied(failure) ? "denied" : "legacy", host });
      return;
    }
    await reread.current();
    if (epoch.current !== attempt) return;
    lock.current = false;
    setBusy(false);
    return valid && receipt && receipt.success
      ? ({ ok: true, key: receipt.data.key, revision: receipt.data.revision } as const)
      : ({ ok: false, code: failure, revision: current.current.revision } as const);
  }
  return { state, data, account: data && accountOf(data), canManage: !!data?.canManage && admin, pending, busy, retry, apply };
}
