/** Every post of the period by its date, against the person's usual. Posts written here in the accent, the rest in grey. */

import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import { compactNumber, formatDate } from "@/lib/display";
import { COUNT_LABEL, hasSettled, typical, type CountKey } from "@/lib/tlPerformance";
import type { TlPersonPost } from "@/lib/thoughtLeadership";

const OURS = "hsl(var(--primary))";
const OTHERS = "#b1b7c1";
const SURFACE = "hsl(var(--background))";

interface Point { t: number; v: number; text: string; ours: boolean; settled: boolean }

function PostTip({ active, payload, metric }: { active?: boolean; payload?: Array<{ payload: Point }>; metric: CountKey }) {
  const p = active ? payload?.[0]?.payload : null;
  if (!p) return null;
  return (
    <div className="max-w-[280px] space-y-1 rounded-[12px] border border-[rgba(255,255,255,0.08)] bg-[rgba(26,29,35,0.95)] p-3 shadow-[0_8px_32px_rgba(0,0,0,0.4)] backdrop-blur-xl">
      <p className="t-label">{formatDate(new Date(p.t))}{p.ours ? ", written in Socialytics" : ""}</p>
      <p className="t-h4 tabular-nums">{p.v.toLocaleString("en-US")} {COUNT_LABEL[metric].toLowerCase()}</p>
      {p.text && <p className="t-label line-clamp-3">{p.text}</p>}
      {!p.settled && <p className="t-label">Still collecting: posted this week.</p>}
    </div>
  );
}

export function ResultsChart({ posts, metric }: { posts: TlPersonPost[]; metric: CountKey }) {
  const points: Point[] = posts.filter((p) => p.published_at && typeof p[metric] === "number")
    .map((p) => ({ t: Date.parse(p.published_at!), v: p[metric]!, text: (p.text ?? "").trim().slice(0, 160), ours: !!p.piece_id, settled: hasSettled(p) }));
  const usual = typical(posts, metric);
  const ours = points.filter((p) => p.ours), others = points.filter((p) => !p.ours);
  const key = (color: string, label: string) => <span className="inline-flex items-center gap-2 t-label"><span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} aria-hidden />{label}</span>;
  return (
    <div className="space-y-3">
      <div className="h-64" role="img" aria-label={`${COUNT_LABEL[metric]} of ${points.length} posts by date${usual === null ? "" : `, usually ${usual}`}. The posts are listed below.`}>
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 12, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.08)" />
            <XAxis type="number" dataKey="t" domain={["dataMin", "dataMax"]} padding={{ left: 16, right: 16 }} tick={{ fontSize: 11 }} tickFormatter={(t: number) => formatDate(new Date(t), { year: false })} />
            <YAxis type="number" dataKey="v" domain={[0, "auto"]} allowDecimals={false} width={44} tick={{ fontSize: 11 }} tickFormatter={(v: number) => compactNumber(v)} />
            <Tooltip content={<PostTip metric={metric} />} cursor={{ stroke: "rgba(255,255,255,0.12)" }} />
            {usual !== null && <ReferenceLine y={usual} stroke="rgba(255,255,255,0.45)" strokeDasharray="4 4" label={{ value: `Usual: ${compactNumber(usual)}`, position: "insideTopRight", fill: "#b1b7c1", fontSize: 12 }} />}
            <Scatter name="Other posts" data={others} fill={OTHERS} stroke={SURFACE} strokeWidth={2} isAnimationActive={false} />
            <Scatter name="Written in Socialytics" data={ours} fill={OURS} stroke={SURFACE} strokeWidth={2} isAnimationActive={false} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      {ours.length > 0 && <div className="flex flex-wrap gap-4">{key(OURS, "Written in Socialytics")}{key(OTHERS, "Other posts")}</div>}
    </div>
  );
}
