import { hasSetting } from "../../lib/settings/map";
import { openYourWays, useYourWaysMounted } from "../../lib/yourWaysPort";
import { SettingRow, SettingSection } from "./parts/SettingRow";

/**
 * New threads' row to "Your ways", his playbook page (docs/agents/master-playbook.md "His page in the window"): one
 * home per setting, so Settings holds none of the page's values, only this way in. The page is One Docket's; the row
 * is drawn while that layout has it mounted, and the old layout shows nothing.
 */
export function WaysSection() {
  const mounted = useYourWaysMounted();
  if (!hasSetting("defaults.ways") || !mounted) return null;
  return (
    <SettingSection of="defaults.ways">
      <SettingRow id="defaults.ways" description="What every new master reads" onOpen={() => openYourWays()} openLabel="Your ways" />
    </SettingSection>
  );
}
