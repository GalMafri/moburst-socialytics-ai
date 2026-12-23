/** Everyone's results side by side: one row a person, opened in place. */

import { Link } from "react-router-dom";
import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { describeChange } from "@/components/ui/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { tlImageUrl } from "@/hooks/useThoughtLeadership";
import type { ResultsPerson } from "@/hooks/useTlPerformance";
import { compactNumber } from "@/lib/display";
import { inPeriod, typical, worksBest, type Counts, type ResultsRange } from "@/lib/tlPerformance";
import { personStatusLabel, personSubtitle } from "@/lib/thoughtLeadership";
import { cn } from "@/lib/utils";

function Change({ previous, current }: { previous: number | null; current: number | null }) {
  const change = describeChange({ previous, current });
  if (!change) return <span className="t-label">No earlier figure</span>;
  const Icon = change.direction === "up" ? TrendingUp : change.direction === "down" ? TrendingDown : Minus;
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap t-label font-semibold", change.direction === "up" ? "!text-success" : change.direction === "down" ? "!text-destructive" : "")}>
      <Icon className="h-3.5 w-3.5" aria-hidden />{change.text}
    </span>
  );
}

export function EveryoneTable({ people, clientNames, posts, range, hrefOf, onOpen }: {
  people: ResultsPerson[];
  /** Client names by id; given only when the list holds more than one client. */
  clientNames: Map<string, string> | null;
  posts: Map<string, Counts[]>;
  range: ResultsRange;
  hrefOf: (personId: string) => string;
  onOpen: (personId: string) => void;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Person</TableHead>
          {clientNames && <TableHead>Client</TableHead>}
          <TableHead className="text-right">Posts</TableHead>
          <TableHead>Typical post</TableHead>
          {range !== "all" && <TableHead>vs. before</TableHead>}
          <TableHead>Works best</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {people.map((p) => {
          const period = inPeriod(posts.get(p.id) ?? [], range);
          const usual = typical(period.now, "reactions"), before = typical(period.before, "reactions");
          const name = p.full_name || p.linkedin_slug;
          const subtitle = personSubtitle(p);
          return (
            <TableRow key={p.id} className="cursor-pointer" onClick={(e) => { if (!(e.target as HTMLElement).closest("a")) onOpen(p.id); }}>
              <TableCell className="min-w-[220px]">
                <span className="flex items-center gap-3">
                  <Avatar name={name} src={tlImageUrl(p.photo_path)} />
                  <span className="min-w-0">
                    <Link to={hrefOf(p.id)} className="t-h4 block break-words rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{name}</Link>
                    {subtitle && <span className="t-label block break-words">{subtitle}</span>}
                  </span>
                </span>
              </TableCell>
              {clientNames && <TableCell className="t-body">{clientNames.get(p.client_id)}</TableCell>}
              <TableCell className="text-right t-body tabular-nums">{period.now.length}</TableCell>
              <TableCell className="whitespace-nowrap">
                {usual === null ? <span className="t-label">Too few posts</span> : <><span className="t-h4 tabular-nums">{compactNumber(usual)}</span> <span className="t-label">{usual === 1 ? "reaction" : "reactions"}</span></>}
              </TableCell>
              {range !== "all" && <TableCell><Change previous={before} current={usual} /></TableCell>}
              <TableCell className="min-w-[180px] t-body">{p.status === "ready" ? worksBest(p.performance) : personStatusLabel(p.status)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
