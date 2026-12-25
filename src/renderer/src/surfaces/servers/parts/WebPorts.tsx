import { useEffect, useState, type FormEvent } from "react";
import type { Server, ServerPort } from "@shared/contract-servers";
import { ErrorLine } from "../../../chrome/ConfirmDialog";
import { Field } from "../../../chrome/DialogField";
import { ModalBody, useModalClose } from "../../../chrome/Modal";
import { Loaded } from "../../../components/bones";
import { PageRow, PageSection } from "../../../components/page";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import type { ServersPartProps } from "../parts";
import { lineOf } from "../said";
import { fullName, hisWebs, own, portWords, useWebOpen } from "../webs";
import { OpenButton } from "./OpenWeb";

/**
 * A dialog's body: what listens on a server now, read as it opens and on Refresh, never in a loop; and any other port,
 * there or on a machine it reaches. `onServer(null)` closes the dialog, once a page has opened.
 */
export function Body(props: ServersPartProps) {
  const server = props.state.servers.find((s) => s.id === props.serverId);
  return server ? <Ports key={server.id} {...props} server={server} /> : null;
}

const FORM = "form";
const SAMPLE: ServerPort[] = [
  { port: 3000, host: "127.0.0.1", name: "Next.js dev server", page: true },
  { port: 5432, host: "127.0.0.1", name: "PostgreSQL", page: false },
  { port: 9090, host: "127.0.0.1", name: "Prometheus", page: true },
];

function Ports({ server, ...props }: ServersPartProps & { server: Server }) {
  const { state, call, thread, onServer } = props;
  const [ports, setPorts] = useState<ServerPort[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [port, setPort] = useState("");
  const [host, setHost] = useState("");
  const opener = useWebOpen(props, thread);
  const close = useModalClose();
  const read = async (live: () => boolean): Promise<void> => {
    try {
      const said = await call("servers.web.ports", { serverId: server.id });
      if (live()) setPorts(said.ports);
    } catch (err) {
      if (live()) setFailed(lineOf(err));
    }
  };
  // read once as the dialog opens
  useEffect(() => {
    let live = true;
    void read(() => live);
    return () => void (live = false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const again = (): void => {
    setPorts(null);
    setFailed(null);
    void read(() => true);
  };
  const open = async (...ask: Parameters<typeof opener.open>): Promise<void> => {
    if ((await opener.open(...ask)) !== "page") return;
    if (close) close(() => onServer(null));
    else onServer(null);
  };
  const number = /^\d{1,5}$/.test(port.trim()) ? Number(port) : 0;
  const good = number > 0 && number < 65536;
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (good && !opener.busy) void open(FORM, { serverId: server.id, port: number, ...(host.trim() ? { host: host.trim() } : {}) });
  };
  const named = hisWebs(state, server.id);
  const nameOf = (p: ServerPort): string => named.find((w) => w.port === p.port && w.host === p.host)?.name ?? p.name ?? portWords(p);
  // those he opened on another machine: this server cannot say what listens there
  const beyond = named.filter((w) => !own(w.host)).map((w): ServerPort => ({ port: w.port, host: w.host, name: w.name, page: w.scheme !== null }));
  // what he can look at comes first
  const listed = (list: readonly ServerPort[]): ServerPort[] => [...list, ...beyond.filter((b) => !list.some((p) => p.port === b.port && p.host === b.host))].sort((a, b) => Number(b.page) - Number(a.page) || a.port - b.port);
  return (
    <ModalBody className="@container/page gap-6">
      <PageSection
        title="Ports"
        action={
          <Button size="sm" variant="ghost" disabled={!ports && !failed} onClick={again}>
            Refresh
          </Button>
        }
      >
        <Loaded
          id="servers:ports"
          label="Reading its ports"
          data={ports && listed(ports)}
          sample={SAMPLE}
          failed={failed ? <p className="py-2 text-[13px] text-pretty text-destructive">{failed}</p> : null}
        >
          {(list) =>
            list.length ? (
              <div className="flex flex-col">
                {list.map((p) => {
                  const key = `${p.host}:${p.port}`;
                  const name = nameOf(p);
                  const words = portWords(p);
                  return (
                    <PageRow key={key} title={name} description={name === words ? undefined : words} error={opener.error(key)}>
                      <OpenButton name={fullName({ ...p, name })} page={p.page} is={opener.is(key)} disabled={opener.busy} onClick={() => void open(key, { serverId: server.id, port: p.port, host: p.host, name: p.name })} />
                    </PageRow>
                  );
                })}
              </div>
            ) : (
              <p className="py-2 text-[13px] text-muted-foreground">Nothing listens on it</p>
            )
          }
        </Loaded>
      </PageSection>
      <PageSection title="Another port">
        <form className="flex items-end gap-2" onSubmit={submit}>
          <Field label="Port" className="w-20 shrink-0">
            <Input inputMode="numeric" value={port} maxLength={5} spellCheck={false} onChange={(event) => setPort(event.target.value)} />
          </Field>
          <Field label="Machine" className="flex-1">
            <Input value={host} maxLength={253} placeholder={server.name} spellCheck={false} autoCapitalize="off" onChange={(event) => setHost(event.target.value)} />
          </Field>
          <Button type="submit" variant="secondary" disabled={!good || opener.busy}>
            <BusyLabel busy={opener.is(FORM) === "opening"} label={opener.is(FORM) === "copied" ? "Copied" : "Open"} busyLabel="Open" />
          </Button>
        </form>
        <ErrorLine error={opener.error(FORM)} />
      </PageSection>
    </ModalBody>
  );
}
