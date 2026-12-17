import { StatusMark, UnreadMark } from "../../../components/ui/status";
import { useInboxUnseen } from "../../../hooks/useInboxUnseen";
import { useComputersMark } from "../../../lib/computers";
import { computersRailMark, railComputersView } from "../../../lib/computersPlace";
import { useDownBox } from "../../../lib/hostState";
import { useMastersMark } from "../../../lib/masters";
import { isWebMode } from "../../../lib/native";
import { useOutboxFailed, useOutboxWaiting, useWorkHosts } from "../../../lib/workSwitch";
import { shell, shellStore } from "../../../stores/shell";

// The rail distinguishes a held send from one that failed. Only the latter
// calls for attention. A running screen gets a still dot in its own row.
export function usePageMarks() {
  const inbox = useInboxUnseen();
  const master = useMastersMark();
  const computers = computersRailMark(useComputersMark(), !!useDownBox());
  const work = useWorkHosts().size > 0;
  const failed = useOutboxFailed();
  const waiting = useOutboxWaiting();
  const marks = {
    inbox: inbox ? "New items" : undefined,
    masters: !isWebMode() && master ? "One needs you" : undefined,
    computers: computers?.state === "waiting" ? "Needs you" : computers ? "Working" : undefined,
    outbox: work && failed ? "Send failed" : work && waiting ? waiting + " held" : undefined,
  };
  const attention = work && failed ? "failed" : marks.masters || computers?.state === "waiting" ? "waiting" : null;
  const position = "pointer-events-none absolute -end-0.5 -top-0.5";
  return {
    description: (id: string) => marks[id as keyof typeof marks],
    prepare(id: string) {
      if (id === "computers" && computers) {
        shell.showComputersView(railComputersView(computers, shellStore.getState().computersView));
      }
    },
    top: attention ? <StatusMark className={position} state={attention} word={false} /> :
      inbox ? <UnreadMark className={position} /> : null,
    label(id: string, label: string) {
      return (
        <>
          <span className={id === "inbox" && inbox ? "truncate font-semibold" : "truncate"}>{label}</span>
          {id === "masters" && marks.masters && <StatusMark state="waiting" word={false} />}
          {id === "computers" && computers && <StatusMark state={computers.state} word={false} still />}
          {id === "outbox" && work && (failed ? <StatusMark state="failed" word={false} /> :
            waiting ? <span className="text-xs text-muted-foreground tabular-nums">{waiting}</span> : null)}
        </>
      );
    },
  };
}
