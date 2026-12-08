// @vitest-environment node
// B8-04: linkedin.status says connected:true (so the person's menu offers only Disconnect and the page shows no
// "Connect" hold) while the kept token cannot be opened (LinkedIn client secret changed). Post to LinkedIn then answers
// "Connect X's LinkedIn first", which the screen gives no way to do without a Disconnect first.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import { accessFor, connectionStatus } from "../../functions/_shared/linkedin/connect.ts";
import { sealToken } from "../../functions/_shared/linkedin/tokenBox.ts";

const NOW = new Date("2026-12-08T10:00:00Z");
const PERSON = "p1";

describe("a connection whose token no longer opens", () => {
  it("is not reported as connected", async () => {
    const sealed = await sealToken("old-client-secret-value", PERSON, "AQV-token-0123456789abcdefghij");
    const m = memDb({
      tl_linkedin_connections: [{ person_id: PERSON, client_id: "c1", member_urn: "urn:li:person:abc", member_name: "Dana Levi", expires_at: new Date(NOW.getTime() + 30 * 86_400_000).toISOString(), token_sealed: sealed }],
      tl_linkedin_posts: [],
    });
    const config = { clientId: "id", clientSecret: "new-client-secret-value" };
    const usable = await accessFor(m.db, config, PERSON, NOW);
    const status = await connectionStatus(m.db, PERSON, NOW, true, config.clientSecret);
    expect(usable).toBeNull();
    expect(status).toMatchObject({ available: true, connected: false, expired: true, member_name: null });
  });

  it("is reported as connected while the token opens", async () => {
    const sealed = await sealToken("the-client-secret-value", PERSON, "AQV-token-0123456789abcdefghij");
    const m = memDb({
      tl_linkedin_connections: [{ person_id: PERSON, client_id: "c1", member_urn: "urn:li:person:abc", member_name: "Dana Levi", expires_at: new Date(NOW.getTime() + 30 * 86_400_000).toISOString(), token_sealed: sealed }],
      tl_linkedin_posts: [],
    });
    expect(await connectionStatus(m.db, PERSON, NOW, true, "the-client-secret-value")).toMatchObject({ connected: true, expired: false, member_name: "Dana Levi" });
  });
});
