import { LimitLineView } from "../../../chrome/LimitStrip";
import { SignInRow } from "../../../chrome/SignInRow";
import { UpdateRow } from "../../../chrome/UpdateRow";
import { Closable, LimitNotice, NoticeBar, NoticeClose, WatchNotice } from "./Notices";

const shut = () => {};

// Presentation only. The preview never opens a stream, installs a build or resumes work.
export function Update() {
  return (
    <NoticeBar>
      <Closable of="update notice" onClose={shut}>
        <UpdateRow state={{ kind: "available", version: "1.0.527", retry: false }}
          onInstall={() => {}} onOpenWhatsNew={() => {}} />
      </Closable>
    </NoticeBar>
  );
}

/** Each update row that takes a close, and Checking…, which takes none. */
export function Updates() {
  return (
    <div className="one-window bg-sidebar text-[13px]">
      <NoticeBar>
        <UpdateRow state={{ kind: "checking" }} />
        <Closable of="update notice" onClose={shut}>
          <UpdateRow state={{ kind: "available", version: "1.0.527", retry: true }} onInstall={() => {}} />
        </Closable>
        <Closable of="update notice" onClose={shut}><UpdateRow state={{ kind: "downloading", percent: 40 }} /></Closable>
        <Closable of="update notice" onClose={shut}><UpdateRow state={{ kind: "ready" }} onInstall={() => {}} /></Closable>
        <Closable of="update notice" onClose={shut} own>
          <UpdateRow state={{ kind: "updated", version: "1.0.527" }} onOpenWhatsNew={() => {}} onDismiss={() => {}} />
        </Closable>
      </NoticeBar>
    </div>
  );
}

export function Watched({ driving = false }: { driving?: boolean }) {
  return <NoticeBar><Closable of="watch notice" onClose={shut}><WatchNotice driving={driving} stop={async () => {}} /></Closable></NoticeBar>;
}

export function All({ two = false }: { two?: boolean }) {
  return (
    <div className="one-window bg-sidebar text-[13px]">
      <NoticeBar>
        <Closable of="watch notice" onClose={shut}><WatchNotice driving={false} stop={async () => {}} /></Closable>
        <Closable of="sign-in notice" onClose={shut}><SignInRow provider="claude" /></Closable>
        <Closable of="update notice" onClose={shut}>
          <UpdateRow state={{ kind: "available", version: "1.0.527", retry: false }}
            onInstall={() => {}} onOpenWhatsNew={() => {}} />
        </Closable>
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
        presses={[{ press: "resume", ids, held: null }]} onPress={() => {}}
        end={<NoticeClose of="Fable is back" onClose={shut} />} />
      {two && <LimitLineView
        line={{ key: "reset", title: "Opus resets 4:00 PM", detail: "3 threads resume then", needsHim: false, accounts: [], ids }}
        presses={[]} onPress={() => {}}
        end={<NoticeClose of="Opus resets 4:00 PM" onClose={shut} />} />}
    </LimitNotice>
  );
}
