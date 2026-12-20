import { createContext, useContext, useState, type ReactNode } from "react";
import type { ResourceAction, ResourceEstimate, ResourceView } from "@shared/contract-resources-made";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { MoreHorizontal } from "../../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { loadToast } from "../../../components/ui/toaster";
import { registry } from "../../../lib/connection";
import { workErrorWords } from "../../../lib/workErrorWords";
import type { Ask, Made } from "./model";

export async function change<T = unknown>(host: string, params: ResourceAction) {
  return (await registry.linkOf(host).request("resources.made.change", params, { retry: false })) as T;
}
export function failed(err: unknown) {
  void loadToast().then((toast) => toast.error(workErrorWords(err) || "Could not change this resource"));
}

const Refresh = createContext(() => {});
export function ResourceActions({ children, refresh }: { children: ReactNode; refresh: () => void }) {
  return <Refresh.Provider value={refresh}>{children}</Refresh.Provider>;
}

type Choice = { id: string; title: string };
export function RowActions({ row }: { row: Made }) {
  const refresh = useContext(Refresh);
  const [editing, setEditing] = useState<"rename" | "move" | null>(null);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [name, setName] = useState(row.title);
  const [busy, setBusy] = useState(false);
  if (!row.filed) return null;
  const { environmentId: host, id } = row;
  const rows = (): MenuRow[] => [
    { kind: "item", id: "pin", label: row.pinned ? "Unpin" : "Pin" },
    // Docket names a run record and keeps it in its master's house.
    ...(row.kind === "run" ? [] : ([{ kind: "item", id: "rename", label: "Rename…" }, { kind: "item", id: "move", label: "Move…" }] as const)),
    { kind: "sep" },
    { kind: "item", id: "trash", label: "Delete", danger: true },
  ];
  async function run(action: ResourceAction) {
    if (busy) return;
    setBusy(true);
    try {
      await change(host, action);
      setEditing(null);
      refresh();
      if (action.act === "trash") {
        const toast = await loadToast();
        toast("Moved to Trash", { action: { label: "Undo", onClick: () => void change(host, { act: "undo", id }).then(refresh, failed) } });
      }
    } catch (e) {
      failed(e);
    }
    // No finally: the React Compiler refuses a component that holds one, and the catch never throws.
    setBusy(false);
  }
  function pick(key: string) {
    if (key === "rename") {
      setName(row.title);
      setEditing(key);
    }
    if (key === "move")
      void change<Choice[]>(host, { act: "destinations", id }).then((items) => {
        setChoices(items);
        setEditing("move");
      }, failed);
    if (key === "pin") void run({ act: "pin", id, on: !row.pinned });
    if (key === "trash") void run({ act: "trash", id });
  }
  const cancel = () => setEditing(null);
  const rename = () => {
    if (name.trim()) void run({ act: "rename", id, title: name.trim() });
  };
  return (
    <>
      <RowsMenu
        label="Resource actions"
        align="end"
        rows={rows}
        onPick={pick}
        trigger={
          <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={`More for ${row.title}`} className="text-muted-foreground">
            <MoreHorizontal aria-hidden />
          </Button>
        }
      />
      {editing === "rename" && (
        <Modal title="Rename resource" onClose={cancel} busy={busy}>
          <ModalBody>
            <Input
              aria-label="Name"
              autoFocus
              value={name}
              maxLength={200}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) rename();
              }}
            />
          </ModalBody>
          <DialogFooter onCancel={cancel} confirmLabel="Rename" pending={busy} disabled={!name.trim() || row.title === name.trim()} onConfirm={rename} />
        </Modal>
      )}
      {editing === "move" && (
        <Modal title="Move to" description={row.title} onClose={cancel} busy={busy}>
          <ModalBody className="gap-1">
            {choices.length ? (
              choices.map((to) => (
                <Button variant="ghost" className="justify-start" key={to.id} disabled={busy} onClick={() => void run({ act: "move", id, to: to.id })}>
                  <span className="truncate">{to.title}</span>
                </Button>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">No other folders in this workspace.</p>
            )}
          </ModalBody>
        </Modal>
      )}
    </>
  );
}

type Estimate = ResourceEstimate & { host: string; master?: string };
const size = (n: number) => (n < 1024 * 1024 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
async function fileAll(listed: readonly Estimate[], refresh: () => void): Promise<void> {
  const results = await Promise.allSettled(listed.filter((e) => e.count).map((e) => change<ResourceEstimate>(e.host, { act: "backfill", master: e.master, confirm: e.token })));
  const toast = await loadToast();
  if (results.some((r) => r.status === "rejected" || r.value.failed)) toast.error("Some files remain. Review the list again.");
  else toast("Filed in Resources");
  refresh();
}

export function Backfill({ asks, refresh }: { asks: readonly Ask[]; refresh: () => void }) {
  const [listed, setListed] = useState<Estimate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const count = listed?.reduce((n, e) => n + e.count, 0) ?? 0;
  async function review() {
    setBusy(true);
    // Outside the try, and no finally: the React Compiler refuses a component whose try holds `?.` or a finally.
    const hosts = new Set(asks.map((a) => a.environmentId));
    const scope = asks[0]?.scope;
    const master = scope && "master" in scope ? scope.master : undefined;
    try {
      const estimates = await Promise.all([...hosts].map(async (host) => ({ host, master, ...(await change<ResourceEstimate>(host, { act: "backfill", master })) })));
      setListed(estimates);
    } catch (e) {
      failed(e);
    }
    setBusy(false);
  }
  async function keep() {
    if (!listed) return;
    setBusy(true);
    await fileAll(listed, refresh).finally(() => {
      setBusy(false);
      setListed(null);
    });
  }
  return (
    <>
      <RowsMenu
        label="Resources"
        align="end"
        rows={() => [{ kind: "item", id: "backfill", label: "Review older files…" }]}
        onPick={() => void review()}
        trigger={
          <Button variant="ghost" size="icon-sm" disabled={busy || !asks.length} aria-label="More resource actions" className="text-muted-foreground">
            <MoreHorizontal aria-hidden />
          </Button>
        }
      />
      {listed && (
        <Modal size="md" title="File older pages and looks" onClose={() => setListed(null)} busy={busy}>
          <ModalBody className="gap-2">
            {count === 0 ? (
              <p className="text-sm text-muted-foreground">No older files to keep.</p>
            ) : (
              <>
                <p className="text-sm">Copy {size(listed.reduce((n, e) => n + e.bytes, 0))} into Resources across the batches below.</p>
                {listed.flatMap((e) =>
                  e.groups.map((g, i) => (
                    <div key={e.host + i} className="grid grid-cols-[minmax(0,1fr)_auto_6rem] gap-3 text-[13px] tabular-nums">
                      <span className="truncate">{g.title}</span>
                      <span>{g.count}</span>
                      <span className="text-end text-muted-foreground">{size(g.bytes)}</span>
                    </div>
                  )),
                )}
              </>
            )}
          </ModalBody>
          {count > 0 && <DialogFooter onCancel={() => setListed(null)} confirmLabel={`File ${count} ${count === 1 ? "item" : "items"}`} pending={busy} onConfirm={() => void keep()} />}
        </Modal>
      )}
    </>
  );
}

export function SavedReader({ title, value, close }: { title: string; value: ResourceView; close: () => void }) {
  return (
    <Modal title={title} onClose={close} size="lg" className="h-[calc(100vh-4rem)] sm:max-w-[min(1080px,calc(100%-2rem))]">
      {"html" in value ? (
        <iframe className="mt-4 min-h-0 w-full flex-1 border-0" title={title} sandbox="" referrerPolicy="no-referrer" srcDoc={value.html} />
      ) : (
        <ModalBody>
          {"pictures" in value ? (
            value.pictures.map((p, i) => (
              <figure key={i}>
                <img src={p.src} alt={p.caption} className="mx-auto max-h-[68vh] max-w-full rounded-lg outline-1 -outline-offset-1 outline-(--image-outline)" />
                <figcaption className="mt-2 text-[13px]">
                  {p.caption}
                  {p.note && <p className="text-muted-foreground">{p.note}</p>}
                </figcaption>
              </figure>
            ))
          ) : "text" in value ? (
            <pre className="whitespace-pre-wrap break-words text-[13px]">{value.text}</pre>
          ) : null}
        </ModalBody>
      )}
    </Modal>
  );
}
