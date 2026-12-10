import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, expect, it } from "vitest";
import { dryRunMapping, licences, proposeMapping, type LocalIdentityRecord, type RegistryResolver } from "../src/index.js";

const rec = (localId: string, number: string | null = "123", extra: Partial<LocalIdentityRecord> = {}): LocalIdentityRecord => ({
  contractVersion: "1", product: "CLINIC", kind: "PRACTITIONER", localOrgId: "t1", localId, market: "EG", nameEn: "Test Person",
  licences: licences("EG_SYNDICATE", number), ...extra,
});
const match = (...ids: string[]): RegistryResolver => async () => ids.map((canonicalId) => ({ canonicalId, status: "VERIFIED", matchedBy: "LICENCE" }));

describe("identity mapping 1.84.0", () => {
  it("proposes a candidate, never a link; conflicts and misses stay for people", async () => {
    expect(await proposeMapping(rec("a"), match("p1"))).toMatchObject({ state: "CANDIDATE", canonicalId: "p1" });
    expect(await proposeMapping(rec("a"), match("p1", "p2"))).toMatchObject({ state: "CONFLICT" });
    expect(await proposeMapping(rec("a"), match())).toMatchObject({ state: "UNMAPPED", reason: "NO_MATCH" });
  });

  it("does not look up a record with no registration and no account", async () => {
    let calls = 0;
    const p = await proposeMapping(rec("a", "  "), async () => { calls++; return []; });
    expect(p.reason).toBe("NO_MATCH_KEY");
    expect(calls).toBe(0);
  });

  it("works standalone: no registry, a failing one, a slow one", async () => {
    expect((await proposeMapping(rec("a"))).reason).toBe("REGISTRY_UNCONFIGURED");
    expect((await proposeMapping(rec("a"), async () => { throw new Error("x"); })).reason).toBe("REGISTRY_UNAVAILABLE");
    expect((await proposeMapping(rec("a"), () => new Promise(() => {}), 5)).reason).toBe("REGISTRY_UNAVAILABLE");
  });

  it("dry run reports duplicates (Arabic digits, spacing) without names or numbers, and stops calling a dead registry", async () => {
    let calls = 0;
    const report = await dryRunMapping([rec("a", "AB 123"), rec("b", "ab١٢٣")], async () => { calls++; throw new Error("down"); });
    expect(report.duplicates).toHaveLength(1);
    expect(report.counts).toEqual({ REGISTRY_UNAVAILABLE: 2 });
    expect(calls).toBe(1);
    expect(JSON.stringify(report)).not.toMatch(/Test Person|123/);
  });

  it("matches the published schema, which refuses extra identifiers", () => {
    const validate = new Ajv({ strict: false }).compile(JSON.parse(readFileSync(new URL("../identity/identity-mapping.v1.schema.json", import.meta.url), "utf8")));
    expect(validate(rec("a", "1", { account: { issuer: "kx", subject: "s" } }))).toBe(true);
    expect(validate({ ...rec("a"), nationalId: "x" })).toBe(false);
  });
});

describe("assumed authorities", () => {
  it("are market-namespaced", async () => {
    const { assumedAuthority } = await import("../src/index.js");
    expect([assumedAuthority.syndicate("EG", "PHARMACIST"), assumedAuthority.facility("SA"), assumedAuthority.tax("EG")]).toEqual(["EG_PHARMACIST_SYNDICATE", "SA_FACILITY_LICENCE", "EG_TAX_REGISTRATION"]);
  });
});
