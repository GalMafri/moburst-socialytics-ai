/**
 * A client's people (spec 7, people list) as cards: avatar, name and role, where each stands, how many pieces this month,
 * and what works for them, which opens their performance.
 */

import { Link } from "react-router-dom";
import { ChevronRight, LineChart, Users } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { tlImageUrl } from "@/hooks/useThoughtLeadership";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { worksBest } from "@/lib/tlPerformance";
import { personStatusLabel, personStatusTone, personSubtitle, type TlPerson } from "@/lib/thoughtLeadership";

/**
 * Columns follow the count so the grid fills the width and the last row is never a lone card where it can be
 * avoided: two people are two halves, four are two by two (four across on a wide screen), one keeps a sensible
 * width, the rest run three across. Full class names, so Tailwind finds them. Design pass 6 Dec 2026.
 */
const peopleCols = (n: number) => (n <= 1 ? "max-w-xl" : n === 2 ? "sm:grid-cols-2" : n % 4 === 0 ? "sm:grid-cols-2 2xl:grid-cols-4" : "sm:grid-cols-2 lg:grid-cols-3");

export function PeopleList({ clientId, people, monthCounts }: { clientId: string; people: TlPerson[]; monthCounts: Map<string, number> | undefined }) {
  if (!people.length) {
    return <EmptyState icon={Users} compact title="No people yet" description="Add a person or a company page by its LinkedIn address." />;
  }
  return (
    <ul className={`grid gap-inner stagger-children ${peopleCols(people.length)}`} aria-label="People">
      {people.map((p) => {
        const n = monthCounts?.get(p.id) ?? 0;
        const name = p.full_name || p.linkedin_slug;
        const subtitle = personSubtitle(p);
        return (
          <li key={p.id} className="glass-inner hover-lift flex min-w-0 flex-col overflow-hidden">
            <Link
              to={`/clients/${clientId}/thought-leadership/${p.id}`}
              className="group flex flex-1 flex-col gap-4 rounded-[12px] p-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
            >
              <span className="flex min-w-0 items-center gap-3">
                <Avatar name={name} src={tlImageUrl(p.photo_path)} />
                <span className="min-w-0 flex-1">
                  <span className="t-h4 block break-words">{name}</span>
                  {subtitle && <span className="t-label block break-words">{subtitle}</span>}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#b1b7c1] transition-transform group-hover:translate-x-0.5" aria-hidden />
              </span>
              <span className="mt-auto flex items-center justify-between gap-2">
                <StatusBadge tone={personStatusTone(p.status)}>{personStatusLabel(p.status)}</StatusBadge>
                <span className="t-label tabular-nums"><span className="t-h4 mr-1">{n}</span>this month</span>
              </span>
            </Link>
            <Link
              to={`/thought-leadership/performance?person=${p.id}`}
              className="flex items-center gap-2 border-t border-[rgba(255,255,255,0.06)] px-card py-3 transition-colors hover:bg-[rgba(255,255,255,0.03)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
            >
              <LineChart className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
              <span className="t-link">Performance</span>
              {/* The badge above already says where someone not read yet stands. */}
              {p.status === "ready" && <span className="t-label ml-auto min-w-0 truncate">{worksBest(p.performance)}</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
