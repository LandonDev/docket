// BrowserPanePreview
/** A dev server's page, drawn where main lays the live view: a third party's page in its own colours, not Docket's. */
export function SamplePage() {
  const row = "flex justify-between py-2 text-[13px]";
  return (
    <div style={{ background: "white", color: "#1f2421" }} className="absolute inset-0 overflow-hidden p-6 font-sans">
      <div className="mb-6 flex justify-between text-sm">
        <span className="font-serif text-lg">Fernhill</span>
        <span>Cart, 2</span>
      </div>
      <h1 className="mb-4 font-serif text-2xl">Checkout</h1>
      <div className={row}>
        <span>Linen apron</span>
        <span>$48.00</span>
      </div>
      <div className={row}>
        <span>Oak spoon set</span>
        <span>$32.00</span>
      </div>
      <div className="mt-4 text-xs">Coupon</div>
      <div className="mt-1 flex gap-2">
        <div style={{ border: "1px solid #d5d8d4" }} className="flex-1 rounded px-2 py-1.5 text-[13px]">SPRING20</div>
        <div style={{ border: "1px solid #2f5d50", color: "#2f5d50" }} className="rounded px-3 py-1.5 text-[13px]">Apply</div>
      </div>
      <div className={`${row} mt-4 font-semibold`}>
        <span>Total</span>
        <span>$64.00</span>
      </div>
    </div>
  );
}

/** A site's sign-in page, as a thread asks to sign it in: made-up names only. */
export function SignInPage() {
  const field = "mt-1 rounded px-2 py-1.5 text-[13px]";
  return (
    <div style={{ background: "white", color: "#1f2421" }} className="absolute inset-0 overflow-hidden p-6 font-sans">
      <div className="mx-auto mt-10 w-72">
        <div className="mb-6 font-serif text-2xl">Fernhill Admin</div>
        <div className="text-xs">Email</div>
        <div style={{ border: "1px solid #d5d8d4", color: "#8a908b" }} className={field}>you@fernhill.example</div>
        <div className="mt-3 text-xs">Password</div>
        <div style={{ border: "1px solid #d5d8d4" }} className={`${field} h-8`} />
        <div style={{ background: "#2f5d50", color: "white" }} className="mt-5 rounded px-3 py-2 text-center text-[13px]">Sign in</div>
      </div>
    </div>
  );
}

/** The float's picture in a preview: the sample page as a still (an SVG data address, drawn by the same page). */
export const STILL = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="576" height="360"><rect width="576" height="360" fill="white"/><text x="24" y="44" font-family="Georgia,serif" font-size="20" fill="#1f2421">Fernhill</text><text x="24" y="96" font-family="Georgia,serif" font-size="28" fill="#1f2421">Checkout</text><text x="24" y="140" font-family="sans-serif" font-size="14" fill="#1f2421">Linen apron</text><text x="500" y="140" font-family="sans-serif" font-size="14" fill="#1f2421">$48.00</text><text x="24" y="172" font-family="sans-serif" font-size="14" fill="#1f2421">Oak spoon set</text><text x="500" y="172" font-family="sans-serif" font-size="14" fill="#1f2421">$32.00</text><rect x="24" y="200" width="420" height="32" rx="4" fill="none" stroke="#d5d8d4"/><text x="34" y="221" font-family="sans-serif" font-size="14" fill="#1f2421">SPRING20</text><rect x="456" y="200" width="96" height="32" rx="4" fill="none" stroke="#2f5d50"/><text x="484" y="221" font-family="sans-serif" font-size="14" fill="#2f5d50">Apply</text><text x="24" y="276" font-family="sans-serif" font-weight="600" font-size="14" fill="#1f2421">Total</text><text x="500" y="276" font-family="sans-serif" font-weight="600" font-size="14" fill="#1f2421">$64.00</text></svg>',
)}`;

const wide = ["beside", "owner", "pages", "servers", "failed", "loading", "float", "web", "address", "needs", "refused", "crashed", "saved", "search", "missing", "http", "signIn", "signInLong", "signInSigning", "signInFailed"].map((scene) => ({
  name: `Browser pane / ${scene}`,
  props: { scene },
  prepare: async (container: HTMLElement) => {
    if (scene !== "pages" && scene !== "saved") return;
    container.querySelector<HTMLButtonElement>(`[aria-label="${scene === "pages" ? "Pages" : "More"}"]`)?.click();
    await new Promise((done) => setTimeout(done, 200));
  },
}));
const narrow = ["narrow", "narrowFloat", "narrowSignIn"].map((scene) => ({ name: `Browser pane, narrow / ${scene}`, props: { scene } }));

export const fixturesByExport = { BrowserPanePreview: wide, BrowserPaneNarrowPreview: narrow };
