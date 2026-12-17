import { LimitLineView } from "../../../chrome/LimitStrip";
import { UpdateRow } from "../../../chrome/UpdateRow";
import { LimitNotice, NoticeBar, WatchNotice } from "./Notices";

// Presentation only. The preview never opens a stream, installs a build or resumes work.
export function Update() {
  return (
    <NoticeBar>
      <UpdateRow state={{ kind: "available", version: "1.0.527", retry: false }}
        onInstall={() => {}} onOpenWhatsNew={() => {}} />
    </NoticeBar>
  );
}

export function Watched({ driving = false }: { driving?: boolean }) {
  return <NoticeBar><WatchNotice driving={driving} stop={async () => {}} /></NoticeBar>;
}

export function Limits() {
  const ids = ["held"];
  return (
    <NoticeBar>
      <LimitNotice provider="claude">
        <LimitLineView
          line={{ key: "held", title: "Fable is back", detail: "1 thread stopped", needsHim: true, accounts: [], ids }}
          presses={[{ press: "resume", ids, held: null }]} onPress={() => {}} />
      </LimitNotice>
    </NoticeBar>
  );
}
