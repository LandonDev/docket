import type { EtaReport, EtaReportResult } from "@shared/contract-eta";
import { reportWords } from "@shared/etaReportWords";
import { Loaded } from "../../../components/bones";
import { PageRow } from "../../../components/page";
import type { Host } from "../parts/hostRpc";
import { SettingSection } from "../parts/SettingRow";
import { useComputerRead } from "./read";

/** The box's reading of 2026-12-07, the 7 days then the 30: the bones' sample, so they stand where the lines land. */
const box = (days: number): EtaReport => ({ days, own: [], board: { runs: 38, heldFirst: 0.3, heldLast: 1, ratio: 2.9 }, bootsPerDay: null });
export const SAMPLE_REPORTS: EtaReport[] = [box(7), box(30)];

/**
 * How good the computer's expected times have been (docs/agents/etas.md "The report"): `eta.report` asked once as the
 * page opens, its lines said by `reportWords` alone, the 7 days then the 30. A computer from before the report answers
 * an error, and the section is not drawn.
 */
export function ExpectedTimes({ host }: { host: Host }) {
  const read = useComputerRead<EtaReportResult>(host, "eta.report");
  // An error, at first or after an answer, draws nothing: lines read before it would stand as this moment's.
  if (read.error) return null;
  const reports = read.value?.reports ?? null;
  // An answer with no window in it is nothing to say, heading and all.
  if (reports && !reports.length) return null;
  return <ExpectedTimesView reports={reports} />;
}

/** The section with its reports passed in, null while they are read (the dom test and the preview draw this). */
export function ExpectedTimesView({ reports }: { reports: EtaReport[] | null }) {
  return (
    <SettingSection of="pc.times">
      <Loaded data={reports} sample={SAMPLE_REPORTS} label="">
        {(drawn) => (
          <div className="flex flex-col">
            {/* Each line is a sentence that wraps: said in body type, not a row's one-line title. */}
            {drawn.flatMap(reportWords).map((line, i) => (
              <PageRow key={i} title={line} className="**:data-[slot=item-title]:line-clamp-none **:data-[slot=item-title]:font-normal" />
            ))}
          </div>
        )}
      </Loaded>
    </SettingSection>
  );
}
