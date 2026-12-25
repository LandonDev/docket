import { useState } from "react";
import type { Server, ServerKey } from "@shared/contract-servers";
import { placesOfKey } from "@shared/servers/rules";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { Page, PageActions, PageRow, PageSection } from "../../../components/page";
import { PAGE_SCROLLER } from "../../../components/pageLayout";
import { Button } from "../../../components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { StatusMark } from "../../../components/ui/status";
import { dayShort } from "../../../lib/duration";
import { INSTALL_WORDS } from "../installs";
import { KeyDialog, NewKey } from "../KeyDialogs";
import type { ServersPartProps } from "../parts";
import { countOf, keyFacts, lineOf } from "../said";
import { takeOff } from "../takeOff";

/** The keys (docs/agents/servers.md "7. Keys, access and links screens"): all of them, or a section of one server's settings. */
export function Body(props: ServersPartProps) {
  const server = props.serverId ? props.state.servers.find((s) => s.id === props.serverId) : undefined;
  return server ? <ServerKeys {...props} server={server} /> : <AllKeys {...props} />;
}

function AllKeys({ env, state, call }: ServersPartProps) {
  const [open, setOpen] = useState<{ is: "new" } | { is: "key"; id: string } | null>(null);
  const close = () => setOpen(null);
  const shared = { env, state, call, onClose: close };
  const dialog = open?.is === "new" ? <NewKey {...shared} /> : open ? <KeyDialog key={open.id} keyId={open.id} {...shared} /> : null;
  // the dialog keeps its place in the tree as the first key comes, so its installs stay on show
  return (
    <>
      {state.keys.length ? (
        <div className={PAGE_SCROLLER}>
          <Page title="Keys">
            <PageActions>
              <Button size="sm" variant="ghost" onClick={() => setOpen({ is: "new" })}>
                New key…
              </Button>
            </PageActions>
            <PageSection>
              {state.keys.map((key) => (
                <PageRow key={key.id} title={key.name} description={keyFacts(key, env)} onOpen={() => setOpen({ is: "key", id: key.id })} openLabel={key.name}>
                  <span className="text-[13px] text-muted-foreground tabular-nums">{countOf(placesOfKey(key.id, state).length, "server")}</span>
                </PageRow>
              ))}
            </PageSection>
          </Page>
        </div>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No keys yet</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" onClick={() => setOpen({ is: "new" })}>
              New key…
            </Button>
          </EmptyContent>
        </Empty>
      )}
      {dialog}
    </>
  );
}

const signsIn = (server: Server, key: ServerKey): boolean => server.auth.by === "key" && server.auth.keyId === key.id;

/** The keys on one server, the one it signs in with first, and an install of another. */
function ServerKeys({ env, state, call, server }: ServersPartProps & { server: Server }) {
  const [making, setMaking] = useState(false);
  const [run, setRun] = useState<{ keyId: string; error: string | null } | null>(null);
  const at = state.keys.filter((k) => placesOfKey(k.id, state).includes(server.id)).sort((a, b) => Number(signsIn(server, b)) - Number(signsIn(server, a)));
  const others = state.keys.filter((k) => k.heldAt === server.reachFrom && !at.includes(k));
  const install = (keyId: string, use: boolean) => {
    setRun({ keyId, error: null });
    call("servers.keys.install", { id: keyId, serverId: server.id, use }).then(
      () => setRun(null),
      (err: unknown) => setRun({ keyId, error: lineOf(err) }),
    );
  };
  // the key on its way, in the row it will have
  const coming = run ? others.find((k) => k.id === run.keyId) : undefined;
  const busy = !!run && run.error === null;
  const rows: MenuRow[] = [...others.map((k): MenuRow => ({ kind: "item", id: k.id, label: k.name })), ...(others.length ? [{ kind: "sep" } as const] : []), { kind: "item", id: "", label: "New key…" }];
  return (
    <PageSection
      title="Keys"
      action={
        <RowsMenu
          label="Install a key"
          align="end"
          rows={rows}
          onPick={(id) => (id ? install(id, at.length === 0) : setMaking(true))}
          trigger={
            <Button size="sm" variant="ghost" disabled={busy}>
              Install…
            </Button>
          }
        />
      }
    >
      {at.map((key) => {
        const on = signsIn(server, key);
        const put = key.installs.find((i) => i.serverId === server.id);
        return (
          <PageRow key={key.id} title={key.name} description={on ? "Signs in" : put ? `Installed ${dayShort(put.at)}` : undefined} error={run?.keyId === key.id ? run.error : null}>
            {run?.keyId === key.id && busy ? (
              <StatusMark state="working" word="Signing in" />
            ) : (
              <>
                {on ? null : (
                  <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={busy} aria-label={`Sign in with ${key.name}`} onClick={() => install(key.id, true)}>
                    Use
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={busy} aria-label={`Take ${key.name} off`} onClick={() => void takeOff(call, key, server)}>
                  Take off…
                </Button>
              </>
            )}
          </PageRow>
        );
      })}
      {coming ? (
        <PageRow title={coming.name} error={run?.error}>
          {busy ? <StatusMark state="working" word={INSTALL_WORDS.working} /> : null}
        </PageRow>
      ) : null}
      {at.length || coming ? null : <p className="py-2 text-xs text-muted-foreground">No keys</p>}
      {making ? <NewKey env={env} state={state} call={call} on={server.id} onClose={() => setMaking(false)} /> : null}
    </PageSection>
  );
}
