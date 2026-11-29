/** A client's people (spec 7, people list): name and role, where each stands, and how many pieces this month. */

import { Link } from "react-router-dom";
import { ChevronRight, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { personStatusLabel, type TlPerson } from "@/lib/thoughtLeadership";

export function PeopleList({ clientId, people, monthCounts }: { clientId: string; people: TlPerson[]; monthCounts: Map<string, number> | undefined }) {
  if (!people.length) {
    return <EmptyState icon={Users} compact title="No people yet" description="Add the people who post as themselves on LinkedIn, by their profile address." />;
  }
  return (
    <ul className="space-y-2" aria-label="People">
      {people.map((p) => {
        const n = monthCounts?.get(p.id) ?? 0;
        const name = p.full_name || p.linkedin_slug;
        return (
          <li key={p.id}>
            <Link to={`/clients/${clientId}/thought-leadership/${p.id}`} className="glass-inner flex items-center gap-4 p-inner hover:bg-[rgba(255,255,255,0.04)]">
              <span className="min-w-0 flex-1">
                <span className="t-h4 block truncate">{name}</span>
                {p.role && <span className="t-secondary block truncate">{p.role}</span>}
              </span>
              <Badge variant="secondary">{personStatusLabel(p.status)}</Badge>
              {n > 0 && <span className="t-secondary hidden sm:inline">{n === 1 ? "1 piece this month" : `${n} pieces this month`}</span>}
              <ChevronRight className="h-4 w-4 text-[#b1b7c1]" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
