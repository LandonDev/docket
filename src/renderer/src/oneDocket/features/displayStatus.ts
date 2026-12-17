import { detailText } from "@shared/statusWords";
import { STATUS_WORD } from "../../components/ui/status";
import { threadStatus } from "../../lib/threadStripModel";

// A list snapshot can have the host's approval text before the live
// waitingOn or asking fields arrive. Keep that detail under the mark.
export function displayStatus(input: Parameters<typeof threadStatus>[0]) {
  const mark = threadStatus(input);
  if (mark.state !== "waiting" || mark.detail) return mark;
  const detail = detailText(input.statusDetail);
  return detail && detail !== STATUS_WORD.waiting ? { ...mark, detail } : mark;
}
