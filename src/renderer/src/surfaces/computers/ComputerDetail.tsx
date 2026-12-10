import { useState } from "react";
import { useLockOverscroll } from "../../hooks/useLockOverscroll";
import { PAGE_SCROLLER, Page } from "../../components/page";
import { useEnvironments } from "../../lib/connection";
import { cn } from "../../lib/cn";
import { isWebMode } from "../../lib/nativeWeb";
import { usePageEscape } from "../../lib/pageEscape";
import { computerOfSection, settingsSectionDescription, settingsSectionTitle, type ComputerPageId } from "../../lib/settings";
import { useFoundRow } from "../../lib/settings/reveal";
import { ComputersHeader } from "../ComputersView";
import { AddComputerHost } from "../settings/computers/AddComputerHost";
import { ComputerLine, OtherComputerPage } from "../settings/computers/ComputerPage";
import { MaySheetHost } from "../settings/computers/MaySheet";
import { WinvmPage, useWinvmKnown } from "../settings/computers/Winvm";
import { FailuresSaidOnce } from "../settings/parts/ReadFailure";

type Props = {
  page: ComputerPageId;
  besideRail?: boolean;
  onBack: () => void;
  onClose: () => void;
  onToggleSidebar: () => void;
};

/**
 * A computer's page in the Computers place (docs/DESIGN.md "Computers", plan-CX-KHTVYn5-u J1c): what Settings' Other
 * computers group held, moved whole. Another computer's page is `OtherComputerPage` under its name and its line; the
 * Windows VM's is `WinvmPage`. Escape and the header's Computers go back to the view under it. A row asked for by its
 * map id (a search hit, a link) is scrolled to and held, as in Settings (`useFoundRow`).
 */
export function ComputerDetail({ page, besideRail = false, onBack, onClose, onToggleSidebar }: Props) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  usePageEscape(onBack, { fields: "blur" });
  useFoundRow(scroller, page);
  const computerId = computerOfSection(page);
  const computer = useEnvironments().find((environment) => environment.id === computerId);
  const web = isWebMode();
  return (
    <div role="region" aria-label="Computers" data-computers-place="computer" className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground">
      <ComputersHeader besideRail={besideRail} onClose={onClose} onToggleSidebar={onToggleSidebar} onBack={onBack} />
      {/* Keyed by the page, so each opens at its top. */}
      <div
        key={page}
        ref={(element) => {
          lockOverscroll(element);
          setScroller(element);
        }}
        className={cn(PAGE_SCROLLER, "overscroll-none")}
      >
        {page === "winvm" ? (
          <VmPage />
        ) : (
          <Page
            title={computer?.name ?? "Computer"}
            description={computer ? <ComputerLine environmentId={computer.id} /> : "This window is no longer linked to that computer."}
          >
            <FailuresSaidOnce>{computer ? <OtherComputerPage key={computer.id} environmentId={computer.id} /> : null}</FailuresSaidOnce>
          </Page>
        )}
      </div>
      <AddComputerHost />
      {web ? null : <MaySheetHost />}
    </div>
  );
}

/** The Windows VM's page: it finds the computer that holds the VM itself, as Settings did for it. */
function VmPage() {
  useWinvmKnown();
  return (
    <Page title={settingsSectionTitle("winvm")} description={settingsSectionDescription("winvm")}>
      <FailuresSaidOnce>
        <WinvmPage />
      </FailuresSaidOnce>
    </Page>
  );
}
