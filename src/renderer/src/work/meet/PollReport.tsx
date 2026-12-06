import { Button } from "../../components/ui/button";
import { Share } from "../icons";
import type { WorkViewProps } from "../views/registry";
import { openShare } from "./place";

/** A poll's report: its header's verbs. The body lands with the report's slice. */
export function ReportHead({ workspace, id }: WorkViewProps & { id: string }) {
  return (
    <Button variant="ghost" size="sm" onClick={() => openShare(workspace.id, id)}>
      <Share />
      Share
    </Button>
  );
}

export function PollReport(_props: WorkViewProps & { id: string }) {
  return null;
}
