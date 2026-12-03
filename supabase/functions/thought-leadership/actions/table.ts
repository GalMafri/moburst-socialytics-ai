// Every user action's handler, for index.ts.

import type { TlActionTable } from "../access.ts";
import { adminActions } from "./admin.ts";
import { companyActions } from "./companies.ts";
import { estimateAction } from "./estimate.ts";
import type { ActionDeps } from "./limits.ts";
import { linkedinActions } from "./linkedin.ts";
import { peopleActions } from "./people.ts";
import { pieceActions } from "./pieces.ts";
import { proofActions } from "./proof.ts";

export function tlActions(deps: ActionDeps): TlActionTable {
  return {
    ...peopleActions(deps),
    ...pieceActions(deps),
    ...proofActions(deps),
    ...adminActions(deps),
    ...linkedinActions(deps),
    ...companyActions(deps),
    estimate: estimateAction(deps),
  };
}
