// supabase/functions/thought-leadership/actions/table.ts
//
// Every user action's handler, in one table for the door (index.ts ACTIONS).
// The door has resolved the target, checked the caller against the rule
// table and swept the client before a handler runs (access.ts).

import type { TlActionTable } from "../access.ts";
import { adminActions } from "./admin.ts";
import { estimateAction } from "./estimate.ts";
import type { ActionDeps } from "./limits.ts";
import { peopleActions } from "./people.ts";
import { pieceActions } from "./pieces.ts";
import { proofActions } from "./proof.ts";

export function tlActions(deps: ActionDeps): TlActionTable {
  return {
    ...peopleActions(deps),
    ...pieceActions(deps),
    ...proofActions(deps),
    ...adminActions(deps),
    estimate: estimateAction(deps),
  };
}
