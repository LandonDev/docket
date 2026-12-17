import { LimitLineView } from "../../../chrome/LimitStrip";
import { SignInRow } from "../../../chrome/SignInRow";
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

export function All({ two = false }: { two?: boolean }) {
  return (
    <div className="one-window bg-sidebar text-[13px]">
      <NoticeBar>
        <WatchNotice driving={false} stop={async () => {}} />
        <SignInRow provider="claude" />
        <UpdateRow state={{ kind: "available", version: "1.0.527", retry: false }}
          onInstall={() => {}} onOpenWhatsNew={() => {}} />
        <Stopped two={two} />
      </NoticeBar>
    </div>
  );
}

export function Limits() {
  return <NoticeBar><Stopped /></NoticeBar>;
}

function Stopped({ two = false }: { two?: boolean }) {
  const ids = ["held"];
  return (
    <LimitNotice provider="claude">
      <LimitLineView
        line={{ key: "held", title: "Fable is back", detail: "1 thread stopped", needsHim: true, accounts: [], ids }}
        presses={[{ press: "resume", ids, held: null }]} onPress={() => {}} />
      {two && <LimitLineView
        line={{ key: "reset", title: "Opus resets 4:00 PM", detail: "3 threads resume then", needsHim: false, accounts: [], ids }}
        presses={[]} onPress={() => {}} />}
    </LimitNotice>
  );
}
