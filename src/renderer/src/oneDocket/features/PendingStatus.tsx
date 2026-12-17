import { StatusMark, threadStateOf } from "../../components/ui/status";

// Pending children may carry a host-specific queue label before their
// session arrives. Keep that label when it isn't a known thread state.
export function PendingStatus({ status }: { status: string }) {
  switch (status) {
    case "queued":
    case "waiting":
    case "error":
    case "paused":
    case "stopped":
      return <StatusMark state={threadStateOf(status)} />;
    default:
      return <span>{status.charAt(0).toUpperCase() + status.slice(1)}</span>;
  }
}
