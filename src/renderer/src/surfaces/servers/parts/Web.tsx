import { useState } from "react";
import type { ServerWeb } from "@shared/contract-servers";
import { MoreHorizontal } from "../../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { Modal } from "../../../chrome/Modal";
import { PageRow, PageSection } from "../../../components/page";
import { Button } from "../../../components/ui/button";
import { copyText } from "../../../lib/clipboard";
import { NameDialog } from "../NameDialog";
import type { ServersPartProps } from "../parts";
import { failed } from "../say";
import { addressHere, fullName, hisWebs, portWords, seatHere, useWebOpen, webName } from "../webs";
import { OpenButton } from "./OpenWeb";
import { Body as Ports } from "./WebPorts";

/** The web apps he opened through a server, and the door to its ports: a section of its settings (docs/agents/servers.md "12. Web apps through a server"). */
export function Body(props: ServersPartProps) {
  const { state, call, serverId } = props;
  const [asked, setAsked] = useState<{ is: "ports" } | { is: "name"; web: ServerWeb } | null>(null);
  const opener = useWebOpen(props);
  const server = state.servers.find((s) => s.id === serverId);
  if (!server) return null;
  const webs = hisWebs(state, server.id);
  const close = () => setAsked(null);
  const pick = (web: ServerWeb, id: string): void => {
    const port = seatHere(web)?.port;
    if (id === "copy" && port) void copyText(addressHere(web, port, state.servers)).catch(failed("Couldn't copy the address"));
    if (id === "name") setAsked({ is: "name", web });
    if (id === "close") void call("servers.web.close", { id: web.id }).catch(failed(`Couldn't close ${webName(web)}`));
    if (id === "remove") void call("servers.web.remove", { id: web.id }).catch(failed(`Couldn't remove ${webName(web)}`));
  };
  return (
    <PageSection
      title="Web apps"
      action={
        <Button size="sm" variant="ghost" onClick={() => setAsked({ is: "ports" })}>
          Open a port…
        </Button>
      }
    >
      {webs.map((web) => (
        <PageRow key={web.id} title={webName(web)} description={factsOf(web)} error={opener.error(web.id) ?? (web.open ? (seatHere(web)?.error ?? web.error) : null)}>
          <OpenButton name={fullName(web)} page={web.scheme !== null} is={opener.is(web.id)} disabled={opener.busy} onClick={() => void opener.open(web.id, web)} />
          <RowsMenu
            label={`More for ${fullName(web)}`}
            align="end"
            rows={menuOf(web)}
            onPick={(id) => pick(web, id)}
            trigger={
              <Button size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label={`More for ${fullName(web)}`}>
                <MoreHorizontal />
              </Button>
            }
          />
        </PageRow>
      ))}
      {webs.length ? null : <p className="py-2 text-xs text-muted-foreground">None opened yet</p>}
      {asked?.is === "ports" ? (
        <Modal title={`Open a port on ${server.name}`} size="md" onClose={close}>
          <Ports {...props} onServer={close} />
        </Modal>
      ) : null}
      {asked?.is === "name" ? <NameDialog title="Rename" confirm="Rename" was={webName(asked.web)} onSave={(name) => call("servers.web.save", { id: asked.web.id, name })} onClose={close} /> : null}
    </PageSection>
  );
}

/** Its port where the title does not say it, and where it answers here while it is open. */
function factsOf(web: ServerWeb): string | undefined {
  const port = web.open ? seatHere(web)?.port : null;
  const facts = [...(web.name ? [portWords(web)] : []), ...(port ? [`${web.name ? "open" : "Open"} at ${web.scheme === null ? "127.0.0.1" : "localhost"}:${port}`] : [])];
  return facts.join(", ") || undefined;
}
const menuOf = (web: ServerWeb): MenuRow[] => [
  // a database's own button copies it
  ...(web.scheme !== null && web.open && seatHere(web)?.port ? [{ kind: "item", id: "copy", label: "Copy address" } satisfies MenuRow] : []),
  { kind: "item", id: "name", label: "Rename…" },
  ...(web.open ? [{ kind: "item", id: "close", label: "Close" } satisfies MenuRow] : []),
  { kind: "sep" },
  { kind: "item", id: "remove", label: "Remove", danger: true },
];
