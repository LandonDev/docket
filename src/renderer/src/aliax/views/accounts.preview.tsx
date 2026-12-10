import { Page } from "@renderer/components/page";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { Region } from "@renderer/components/bones";
import { googleReport, type GoogleHost } from "@aliax/lib/googleAccounts";
import { AccountsAtRest, AccountsView, type AccountsViewProps } from "./accounts";
import { GoogleSection } from "./GoogleSection";

/**
 * The Accounts page's frame around its view, drawn with no snapshot, for
 * `bun run ui:preview src/renderer/src/aliax/views/accounts.preview.tsx#AccountsPagePreview
 * --width 1400`: the page at the pane's width, so the table and the stacked
 * form show at the widths they ship at. Rendered by nothing in the app.
 */
export function AccountsPagePreview({
  waiting = false,
  google,
  ...props
}: AccountsViewProps & { /** The services' read is out: the page's bones. */ waiting?: boolean; /** Antigravity's computers, drawn after the providers as pages.tsx draws them. */ google?: GoogleHost[] }) {
  return (
    <Page
      title="Accounts"
      width="table"
      actions={
        // The page's Refresh as pages.tsx draws it, so the title line's edge shows against the sections' ⋯.
        <Button variant="ghost" size="sm">
          <BusyLabel busy={false} label="Refresh" align="end" />
        </Button>
      }
    >
      {waiting ? (
        <Region loading hold={0} label="Loading accounts" bones={AccountsAtRest} />
      ) : (
        <AccountsView {...props} childReports={google?.flatMap((h) => h.accounts.flatMap((a) => googleReport(h, a) ?? []))}>
          {google ? <GoogleSection hosts={google} onSignIn={() => {}} onSignOut={() => {}} onEdit={() => {}} /> : null}
        </AccountsView>
      )}
    </Page>
  );
}
