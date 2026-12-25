import { useState } from "react";
import type { ServerPass } from "@shared/contract-servers";
import { PageRow, PageSection } from "../../../components/page";
import { Button } from "../../../components/ui/button";
import { dayTime } from "../../../lib/duration";
import { AccessChoice, JobsRow, type AccessAt } from "../AccessChoice";
import type { ServersPartProps } from "../parts";
import { lineOf } from "../said";
import { useThreadNames } from "../threads";

/** What agents may do on one server (docs/agents/servers.md "Access"), in its settings. A group's is `GroupAccess`. */
export function Body(props: ServersPartProps) {
  if (!props.serverId) return null;
  const of: AccessAt = { at: "server", id: props.serverId };
  const passes = props.state.passes.filter((p) => p.serverId === props.serverId);
  return (
    <>
      <PageSection title="Agents">
        <AccessChoice of={of} state={props.state} call={props.call} />
        <JobsRow of={of} env={props.env} state={props.state} call={props.call} />
      </PageSection>
      <Passes call={props.call} passes={passes} />
    </>
  );
}

/** The threads he allowed until he says otherwise, each with its end. */
function Passes({ passes, call }: Pick<ServersPartProps, "call"> & { passes: readonly ServerPass[] }) {
  const [failed, setFailed] = useState<{ id: string; line: string } | null>(null);
  const nameOf = useThreadNames(passes.map((p) => p.sessionId));
  if (!passes.length) return null;
  return (
    <PageSection title="Threads that need not ask">
      {passes.map((p) => (
        <PageRow key={p.id} title={nameOf(p.sessionId)} description={`Since ${dayTime(p.at)}`} error={failed?.id === p.id ? failed.line : null}>
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => void call("servers.pass.end", { id: p.id }).catch((err: unknown) => setFailed({ id: p.id, line: lineOf(err) }))}>
            End
          </Button>
        </PageRow>
      ))}
    </PageSection>
  );
}
