import { useState } from "react";
import type { Server, ServerPass } from "@shared/contract-servers";
import { accessOf, jobsOf } from "@shared/servers/rules";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { Page, PageRow, PageSection } from "../../../components/page";
import { PAGE_SCROLLER } from "../../../components/pageLayout";
import { Button } from "../../../components/ui/button";
import { dayTime } from "../../../lib/duration";
import { ACCESS_WORD, AccessChoice, GroupAccess, jobsLine, JobsRow, useJobs, type AccessAt } from "../AccessChoice";
import type { ServersPartProps } from "../parts";
import { lineOf } from "../said";
import { useThreadNames } from "../threads";

/** What agents may do (docs/agents/servers.md "Access"): a section of one server's settings, or every group and server at once. */
export function Body(props: ServersPartProps) {
  const server = props.serverId ? props.state.servers.find((s) => s.id === props.serverId) : undefined;
  return server ? <ServerAccess {...props} server={server} /> : <AllAccess {...props} />;
}

function ServerAccess({ server, ...props }: ServersPartProps & { server: Server }) {
  const of: AccessAt = { at: "server", id: server.id };
  const passes = props.state.passes.filter((p) => p.serverId === server.id);
  return (
    <>
      <PageSection title="Agents">
        <AccessChoice of={of} state={props.state} call={props.call} />
        <JobsRow of={of} env={props.env} state={props.state} call={props.call} />
      </PageSection>
      <Passes {...props} passes={passes} />
    </>
  );
}

/** The threads he allowed until he says otherwise, each with its end. */
function Passes({ passes, state, call, named = false }: ServersPartProps & { passes: readonly ServerPass[]; named?: boolean }) {
  const [failed, setFailed] = useState<{ id: string; line: string } | null>(null);
  const nameOf = useThreadNames(passes.map((p) => p.sessionId));
  if (!passes.length) return null;
  return (
    <PageSection title="Threads that need not ask">
      {passes.map((p) => {
        const on = state.servers.find((s) => s.id === p.serverId)?.name;
        return (
          <PageRow key={p.id} title={nameOf(p.sessionId)} description={`${named && on ? `On ${on}, since` : "Since"} ${dayTime(p.at)}`} error={failed?.id === p.id ? failed.line : null}>
            <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => void call("servers.pass.end", { id: p.id }).catch((err: unknown) => setFailed({ id: p.id, line: lineOf(err) }))}>
              End
            </Button>
          </PageRow>
        );
      })}
    </PageSection>
  );
}

function AllAccess(props: ServersPartProps) {
  const { env, state } = props;
  const jobs = useJobs(env);
  const [open, setOpen] = useState<AccessAt | null>(null);
  const apart = state.servers.filter((s) => s.access !== null || s.jobs || !state.groups.some((g) => g.id === s.groupId));
  const word = (text: string) => <span className="text-[13px] text-muted-foreground">{text}</span>;
  const about = (ids: readonly string[] | null) => (ids ? jobsLine(ids, jobs) : undefined);
  const close = () => setOpen(null);
  return (
    <div className={PAGE_SCROLLER}>
      <Page title="Access">
        {state.groups.length ? (
          <PageSection title="Groups">
            {[...state.groups].sort((a, b) => a.position - b.position).map((g) => (
              <PageRow key={g.id} title={g.name} description={about(g.jobs ?? null)} onOpen={() => setOpen({ at: "group", id: g.id })} openLabel={g.name}>
                {word(ACCESS_WORD[g.access ?? "ask"])}
              </PageRow>
            ))}
          </PageSection>
        ) : null}
        {apart.length ? (
          <PageSection title={state.groups.length ? "Set on their own" : undefined}>
            {apart.map((s) => (
              <PageRow key={s.id} title={s.name} description={about(jobsOf(s, state.groups))} onOpen={() => setOpen({ at: "server", id: s.id })} openLabel={s.name}>
                {word(ACCESS_WORD[accessOf(s, state.groups)])}
              </PageRow>
            ))}
          </PageSection>
        ) : null}
        <Passes {...props} passes={state.passes} named />
      </Page>
      {open?.at === "group" ? <GroupAccess groupId={open.id} env={env} state={state} call={props.call} onClose={close} /> : null}
      {open?.at === "server" ? (
        <Modal title={state.servers.find((s) => s.id === open.id)?.name ?? "Server"} size="sm" onClose={close}>
          <ModalBody>
            <PageSection title="Agents">
              <AccessChoice of={open} state={state} call={props.call} />
              <JobsRow of={open} env={env} state={state} call={props.call} />
            </PageSection>
          </ModalBody>
          <DialogFooter confirmLabel="Done" closeOnConfirm onConfirm={close} />
        </Modal>
      ) : null}
    </div>
  );
}
