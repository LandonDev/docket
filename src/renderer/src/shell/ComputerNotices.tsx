import { ComputerAskToasts } from "../chrome/ComputerAskToasts";
import { FarAskToasts, MacBridgeToasts } from "../chrome/MacBridgeCards";

export function ComputerNotices() {
  return (
    <>
      <MacBridgeToasts />
      <FarAskToasts />
      <ComputerAskToasts />
    </>
  );
}
