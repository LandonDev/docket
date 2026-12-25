import { useState } from "react";
import type { ServersState } from "@shared/contract-servers";
import { Modal } from "../../chrome/Modal";
import { Button } from "../../components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "../../components/ui/sheet";
import { TruncateTip } from "../../components/tip";
import { GroupAccess } from "./AccessChoice";
import { AddServers } from "./AddServers";
import { ChangedKeyDialog } from "./ChangedKey";
import { Connection } from "./Connection";
import { panesOf } from "./layout";
import { LendDialog } from "./Lend";
import { remove } from "./menus";
import { NameDialog } from "./NameDialog";
import { isBuilt, type ServersPartId, type ServersPartProps } from "./parts";
import { Seat } from "./Seat";
import { tabName } from "./Strip";
import { page, usePage } from "./tabs";

/** The dialog or the sheet the page shows, one at a time (`page.ask`). */
type At = Pick<ServersPartProps, "env" | "state" | "call">;
const close = (): void => page.ask(null);

export function Asked(at: At) {
  const asked = usePage((s) => s.asked);
  const tabs = usePage((s) => s.layout.tabs);
  const { state, call } = at;
  if (!asked) return null;
  if (asked.is === "add") return <AddServers {...at} groupId={asked.groupId ?? null} onClose={close} />;
  if (asked.is === "settings") return <Settings key={asked.serverId} {...at} serverId={asked.serverId} />;
  if (asked.is === "access") return <GroupAccess {...at} groupId={asked.groupId} onClose={close} />;
  if (asked.is === "identity") return <ChangedKeyDialog {...at} serverId={asked.serverId} onClose={close} />;
  if (asked.is === "lend") return <LendDialog state={state} serverId={asked.serverId} onClose={close} />;
  if (asked.is === "import")
    return (
      <Modal title="From SSH config" size="md" onClose={close}>
        <Seat id="importing" {...at} serverId={null} onServer={close} />
      </Modal>
    );
  if (asked.is === "web") {
    const server = state.servers.find((s) => s.id === asked.serverId);
    return server ? (
      <Modal title={`Open a port on ${server.name}`} size="md" onClose={close}>
        <Seat id="webPorts" {...at} serverId={server.id} onServer={close} />
      </Modal>
    ) : null;
  }
  if (asked.is === "rename") {
    const tab = tabs.find((t) => t.id === asked.tabId);
    // one that is still opening has no terminal to name
    if (!tab || (panesOf(tab).length === 1 && !panesOf(tab)[0]!.terminalId)) return null;
    return <NameDialog title="Rename" confirm="Rename" was={tabName(state, tab)} onSave={(name) => page.rename(tab.id, name)} onClose={close} />;
  }
  const { groupId, serverIds = [] } = asked;
  const group = state.groups.find((g) => g.id === groupId);
  return (
    <NameDialog
      title={group ? `Rename ${group.name}` : "New group"}
      confirm={group ? "Rename" : "Make group"}
      was={group?.name ?? ""}
      taken={(name) => state.groups.some((g) => g.id !== group?.id && g.name.toLowerCase() === name.toLowerCase())}
      onSave={async (name) => {
        const saved = await call("servers.group.save", { ...(group ? { id: group.id } : {}), name });
        for (const id of serverIds) await call("servers.save", { id, patch: { groupId: saved.id } });
      }}
      onClose={close}
    />
  );
}

/** What stands under a server's connection. Each draws its own title, for its act stands beside it. */
const SECTIONS: readonly ServersPartId[] = ["keys", "access", "pairs", "web"];

function Settings({ serverId, ...at }: At & { serverId: string }) {
  const [open, setOpen] = useState(true);
  const server = (at.state as ServersState).servers.find((s) => s.id === serverId);
  if (!server) return null;
  const shut = (then: string | null): void => {
    setOpen(false);
    if (then) page.open(then);
  };
  return (
    <Sheet open={open} onOpenChange={(next) => !next && setOpen(false)} onOpenChangeComplete={(next) => !next && close()}>
      <SheetContent>
        <SheetHeader>
          <TruncateTip text={server.name}>
            <SheetTitle className="truncate">{server.name}</SheetTitle>
          </TruncateTip>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-x-hidden overflow-y-auto px-5 pb-5">
          <Connection server={server} {...at} />
          {SECTIONS.map((id) => (isBuilt(id) ? <Seat key={id} id={id} {...at} serverId={serverId} onServer={shut} /> : null))}
          <div className="mt-auto">
            <Button size="sm" variant="ghost" className="-ms-2.5 text-muted-foreground hover:text-destructive" onClick={() => void remove(at.state, [server])}>
              Delete…
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
