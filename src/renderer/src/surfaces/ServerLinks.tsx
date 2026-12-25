import { Button } from "../components/ui/button";
import type { Block } from "../lib/session";
import { useServerNames } from "../lib/serverNames";
import { serverStepAt } from "../lib/serverStepAt";
import { sessionStore, useSessionMetaValue } from "../lib/tcserver/store";
import { openServerNamed } from "../lib/threadServers";
import { useTranscriptSession } from "./transcriptSession";

const LINKS = 3;

/**
 * "on web-1" at the end of a server step's row: each server a link to that command, terminal or folder beside the
 * thread (docs/agents/servers.md "9. Terminals in threads"). The row itself opens the call's own record, as any row does.
 */
export function ServerStepLinks({ block, on }: { block: Block; on: readonly string[] }) {
  const sessionId = useTranscriptSession();
  if (!on.length) return null;
  if (!sessionId || on.length > LINKS) return <span className="text-muted-foreground">on {on.length} servers</span>;
  return (
    <span className="flex items-center gap-1 text-muted-foreground">
      on
      {on.map((name) => (
        <ServerLink key={name} name={name} onOpen={() => void openServerNamed(sessionId, name, serverStepAt(block, name))} />
      ))}
    </span>
  );
}

const used = (meta: { servers?: { id: string }[] }): string => (meta.servers ?? []).map((u) => u.id).join("\n");
/** The servers a subagent or a batch thread used, on the row that started it: each opens beside the thread he is in. */
export function ChildServerLinks({ id }: { id: string }) {
  const sessionId = useTranscriptSession();
  const key = useSessionMetaValue(id, used) ?? "";
  const names = useServerNames(key !== "");
  if (!key || !sessionId || !names) return null;
  const mine = key.split("\n").flatMap((serverId) => names.find((s) => s.id === serverId) ?? []);
  if (mine.length > LINKS) return <span className="text-muted-foreground">{mine.length} servers</span>;
  return mine.map((s) => <ServerLink key={s.id} name={s.name} onOpen={() => void openServerNamed(sessionId, s.id, { terminal: lastTerminal(id, s.id) })} />);
}
const lastTerminal = (id: string, serverId: string): string | undefined => sessionStore.metaOf(id)?.servers?.find((u) => u.id === serverId)?.made.findLast((m) => m.startsWith("terminal_"));

function ServerLink({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <Button
      variant="link"
      size="xs"
      aria-label={`Open ${name} here`}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      className="h-auto max-w-40 min-w-0 px-0 text-[13px] font-normal text-foreground underline-offset-2 hover:underline focus-visible:underline"
    >
      <span className="truncate">{name}</span>
    </Button>
  );
}
