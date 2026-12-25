import { Button } from "../../../../components/ui/button";
import { Modal, ModalBody } from "../../../../chrome/Modal";
import { registry } from "../../../../lib/connection";
import { useHostRead } from "../../../../lib/connection/hostRead";
import { LoadingLine } from "../../../SurfaceSkeleton";
import { RUN_PLAN_BRIEF, type RunPlanBrief } from "./planWire";

/** The brief of a thread still to start, as its start will send it: the host's own copy, read when it opens. */
export function BriefDialog({ masterId, environmentId, item, onClose }: { masterId: string; environmentId: string; item: { id: string; title: string }; onClose: () => void }) {
  const link = registry.link(environmentId);
  const brief = useHostRead(link, () => link!.request<RunPlanBrief>(RUN_PLAN_BRIEF, { masterId, itemId: item.id }), `${masterId}:${item.id}`);
  return (
    <Modal title={item.title} onClose={onClose} className="max-h-[min(40rem,80vh)]">
      <ModalBody>
        <BriefText brief={brief.value} failed={!!brief.error} onRetry={brief.retry} />
      </ModalBody>
    </Modal>
  );
}

function BriefText({ brief, failed, onRetry }: { brief: RunPlanBrief | undefined; failed: boolean; onRetry: () => void }) {
  if (brief) return <p className="text-[13px] leading-5 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{brief.text}</p>;
  if (brief === null) return <p className="text-[13px] text-muted-foreground">It has started, or it left the plan.</p>;
  if (!failed) return <LoadingLine label="Loading the brief" />;
  return (
    <div role="alert" className="flex items-center gap-2 text-[13px] text-muted-foreground">
      <span className="flex-1">Couldn't load the brief</span>
      <Button variant="ghost" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
