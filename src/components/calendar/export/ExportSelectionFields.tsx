/** The dates and networks fields of Export PDF and Send for approval (useExportSelection). */

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segment, SegmentedGroup } from "@/components/ui/segmented";
import { rangeLabel } from "@/lib/calendarExport";
import type { ExportSelection } from "./useExportSelection";

export function ExportSelectionFields({ s, idPrefix }: { s: ExportSelection; idPrefix: string }) {
  return (
    <>
      <div className="space-y-2">
        <SegmentedGroup label="Dates">
          <Segment active={s.mode === "week"} onClick={() => s.setMode("week")}>Week on screen</Segment>
          <Segment active={s.mode === "dates"} onClick={() => s.setMode("dates")}>Choose dates</Segment>
        </SegmentedGroup>
        {s.mode === "dates" && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-from`}>From</Label>
              <Input id={`${idPrefix}-from`} type="date" value={s.dates.from} onChange={(e) => s.setDates((d) => ({ ...d, from: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-to`}>To</Label>
              <Input id={`${idPrefix}-to`} type="date" value={s.dates.to} onChange={(e) => s.setDates((d) => ({ ...d, to: e.target.value }))} />
            </div>
          </div>
        )}
        {!s.problem && <p className="t-secondary">{rangeLabel(s.from, s.to)}</p>}
      </div>

      {s.networks.length > 0 && (
        <div className="space-y-2">
          <p className="t-subhead">Networks</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {s.networks.map((n) => (
              <div key={n.key} className="flex items-center gap-2">
                <Checkbox id={`${idPrefix}-network-${n.key}`} checked={!s.left.has(n.key)} onCheckedChange={() => s.toggle(n.key)} />
                <Label htmlFor={`${idPrefix}-network-${n.key}`}>{n.name}</Label>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
