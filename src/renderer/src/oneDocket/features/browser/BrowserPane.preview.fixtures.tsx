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


export default ["beside", "owner", "pages", "servers", "failed", "loading", "float", "narrow"].map((scene) => ({ name: `Browser pane / ${scene}`, props: { scene } }));
