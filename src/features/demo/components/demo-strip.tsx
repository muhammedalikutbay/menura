import { DEMO_TTL_HOURS } from "../config";
import { EndDemoButton } from "./end-demo";

/** Calm notice under the dashboard header for demo visitors. Hidden in print. */
export function DemoStrip() {
  return (
    <div role="region" aria-label="Demo bilgisi" className="print:hidden px-4 pt-6 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-[1200px] items-center justify-between gap-3 rounded-lg bg-accent-soft py-2.5 pr-2.5 pl-4 text-fg sm:gap-4">
        <p className="type-caption min-w-0 sm:text-[15px] sm:font-normal text-pretty">
          <strong className="font-semibold">Demo restorandasınız.</strong> Değişiklikleriniz yalnızca bu demoda geçerli ve{" "}
          {DEMO_TTL_HOURS} saat sonra silinir.
        </p>
        <EndDemoButton className="shrink-0" size="md" />
      </div>
    </div>
  );
}
