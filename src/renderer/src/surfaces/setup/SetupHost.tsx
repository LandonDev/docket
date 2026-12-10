import { ComputerAllowToasts } from "../../chrome/ComputerAllowToasts";
import { ComputerOfferToasts } from "../../chrome/ComputerOfferToasts";
import { SetupFirstRun } from "./SetupFirstRun";

/**
 * The setup link's parts that live for the whole window (docs/agents/pc-setup.md
 * "The screens"): the giver's Allow notice, a sign-in his own computer offered, and the computer's first screen. They
 * ride the `setupHost` chunk, mounted by App after the first paint; the entry
 * carries the chunk's port alone.
 */
export function SetupHost() {
  return (
    <>
      <ComputerAllowToasts />
      <ComputerOfferToasts />
      <SetupFirstRun />
    </>
  );
}
