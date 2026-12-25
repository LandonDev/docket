import type { Server, ServersState } from "@shared/contract-servers";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { copyText } from "../../lib/clipboard";
import { failed } from "./say";

/** `ssh deploy@db.example.com -p 2222`: what signs in from a session with the key lent to it. */
export const sshTo = ({ user, host, port }: Pick<Server, "user" | "host" | "port">): string => `ssh ${user}@${host}${port === 22 ? "" : ` -p ${port}`}`;

/** Over a terminal with a key lent to it: the servers it reaches, each a press that copies its command. */
export function LentTo({ state, lends }: { state: Pick<ServersState, "servers">; lends: readonly string[] | undefined }) {
  const to = (lends ?? []).flatMap((id) => state.servers.find((s) => s.id === id) ?? []);
  if (!to.length) return null;
  return (
    <div className="flex h-7 shrink-0 items-center gap-1 border-b border-border ps-3 pe-1 text-xs text-muted-foreground">
      <span className="shrink-0">Can sign in to</span>
      <div className="scrollbar-none flex min-w-0 flex-1 items-center overflow-x-auto">
        {to.map((s) => (
          <Tip key={s.id} label={`Copy ${sshTo(s)}`}>
            <Button size="xs" variant="ghost" className="shrink-0" onClick={() => void copyText(sshTo(s)).catch(failed("Couldn't copy it"))}>
              {s.name}
            </Button>
          </Tip>
        ))}
      </div>
    </div>
  );
}
