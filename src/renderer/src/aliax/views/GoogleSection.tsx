import { useContext } from "react";
import type { AntigravityAccountView } from "@shared/contract-antigravity";
import { MoreHorizontal } from "@renderer/chrome/icons";
import { PageEmpty, PageRow, PageSection } from "@renderer/components/page";
import { Button } from "@renderer/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@renderer/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@renderer/components/ui/tooltip";
import { DEFAULT_COLOR, useNow } from "@aliax/lib/accounts";
import { googleReport, type GoogleHost } from "@aliax/lib/googleAccounts";
import { barColumns, PageBars, UsageBars } from "./accounts/row";

export interface GoogleSectionProps {
  /** The computers where agy is installed; the section is drawn only when there is one. */
  hosts: GoogleHost[];
  /** Add account on a computer, or Sign in for a signed-out account there. */
  onSignIn: (environmentId: string, account?: AntigravityAccountView) => void;
  onSignOut: (environmentId: string, account: AntigravityAccountView) => void;
  /** Rename or recolour an account, on the computer that keeps it. */
  onEdit: (environmentId: string, account: AntigravityAccountView) => void;
}

/**
 * Antigravity's Google accounts on the Accounts page (docs/agents/antigravity.md "Sign-in and sign-out"): one row per
 * account on each computer with agy, laid out as the other providers' rows, in its own colour. agy gives no email, so
 * the name he gives it is all that tells two apart: Edit… renames and recolours it on its computer. Each sign-in lives on the computer that
 * made it, so Add account asks which computer when there are several. A signed-in row draws its usage in the page's
 * columns (`PageBars`, AccountsView), or in its own outside the page; a signed-out row has no meters.
 */
export function GoogleSection({ hosts, onSignIn, onSignOut, onEdit }: GoogleSectionProps) {
  const page = useContext(PageBars);
  const live = useNow(page ? null : 30_000);
  if (hosts.length === 0) return null;
  const several = hosts.length > 1;
  const adders = hosts.filter((h) => h.may);
  const rows = hosts.flatMap((h) => h.accounts.map((a) => ({ host: h, account: a, report: googleReport(h, a) })));
  const now = page?.now ?? live;
  const columns = page?.columns ?? barColumns(rows.map((r) => ({ report: r.report, headroom: undefined })), now);
  const section = (
    <PageSection
      title="Antigravity"
      action={
        adders.length > 1 ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="sm" />}>Add account</DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {adders.map((h) => (
                <DropdownMenuItem key={h.environmentId} onClick={() => onSignIn(h.environmentId)}>
                  On {h.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : adders.length === 1 ? (
          <Button variant="ghost" size="sm" onClick={() => onSignIn(adders[0].environmentId)}>
            Add account
          </Button>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <PageEmpty>No accounts saved</PageEmpty>
      ) : (
        rows.map(({ host, account, report }) => (
          <PageRow
            key={`${host.environmentId}:${account.name}`}
            // The providers' rows' layout (row.tsx): a table line from 48rem, the usage columns under the name below it.
            className="@max-3xl/accounts:gap-y-2 @max-3xl/accounts:[&>[data-slot=item-actions]]:contents [&>[data-slot=item-actions]]:gap-3"
            media={<span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: account.color ?? DEFAULT_COLOR }} />}
            title={<span className="truncate">{account.label}</span>}
            description={several ? (account.email ? `${account.email} on ${host.name}` : `On ${host.name}`) : account.email}
          >
            {account.signedIn === false ? null : (
              <UsageBars
                name={account.label}
                report={report}
                headroom={undefined}
                columns={columns}
                now={now}
                className="order-last basis-full ps-4 @3xl/accounts:order-none @3xl/accounts:basis-auto @3xl/accounts:ps-0"
              />
            )}
            {host.may ? (
              <span data-slot="account-controls" className="flex items-center gap-2">
                {account.signedIn === false ? (
                  <Button variant="ghost" size="sm" onClick={() => onSignIn(host.environmentId, account)}>
                    Sign in
                  </Button>
                ) : (
                  // The switch's place, held as a key's row holds it, so the usage columns line up with the providers'.
                  <span aria-hidden className="w-8" />
                )}
                <DropdownMenu>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More actions for ${account.label}`} className="text-muted-foreground" />} />
                      }
                    >
                      <MoreHorizontal />
                    </TooltipTrigger>
                    <TooltipContent>More</TooltipContent>
                  </Tooltip>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => onEdit(host.environmentId, account)}>Edit…</DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onClick={() => onSignOut(host.environmentId, account)}>
                      Sign out…
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            ) : account.signedIn === false ? null : (
              // The controls' room (the switch, the gap, the More button), so the usage columns still line up.
              <span aria-hidden data-slot="account-controls" className="w-17" />
            )}
          </PageRow>
        ))
      )}
    </PageSection>
  );
  // Outside the page (a preview) the section is its own container, so its rows take the page's layout.
  return page ? section : <div className="@container/accounts">{section}</div>;
}
