import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { CONTRACTS_VERSION } from "../src/index.js";

/** G-XP-01 (decisions 2a-A, 2b-A): the Radiology partner API Kiorex calls, 1.35.0 (additive). */
const json = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const doc = json("openapi/kiorly-radiology-partner.v1.openapi.json");
const compile = (name: string) => { const ajv = new (Ajv2020 as any)({ strict: false }); (addFormats as any)(ajv); return ajv.compile({ components: doc.components, $ref: `#/components/schemas/${name}` }); };

describe("Radiology partner API 1.35.0", () => {
  it("version", () => { expect(CONTRACTS_VERSION).toMatch(/^1\.(35|36|37|38|39)\.\d+$/); });
  it("six operations, each secured by the Passport client-credentials scheme with the right scope", () => {
    const ops = Object.values<any>(doc.paths).flatMap((p) => Object.values<any>(p));
    expect(ops.map((o) => o.operationId).sort()).toEqual(["partnerBook", "partnerBookingStatus", "partnerCancel", "partnerListFacilities", "partnerListServices", "partnerListSlots"]);
    for (const o of ops) { const scope = o.security[0].passportClientCredentials[0]; expect(["radiology.partner.read", "radiology.partner.book"]).toContain(scope); expect(o.responses["401"]).toBeTruthy(); expect(o.responses["503"]).toBeTruthy(); }
    expect(doc.paths["/partner/v1/bookings"].post.security[0].passportClientCredentials).toEqual(["radiology.partner.book"]);
    expect(doc.components.securitySchemes.passportClientCredentials.flows.clientCredentials).toBeTruthy();
  });
  it("a booking request needs the per-centre patient reference and the received referral with its consent token, and refuses anything else", () => {
    const v = compile("BookingRequest");
    const ok = { sourceRef: "kx_ib_1", facilityId: "br1", serviceId: "svc1", slotStartsAt: "2027-03-04T10:00:00.000Z", patient: { kiorexPatientRef: "kxp_1" }, referral: { referralId: "rr_1", version: 1, digestSha256: "a".repeat(64), consentToken: "ct" } };
    expect(v(ok)).toBe(true);
    expect(v({ ...ok, patient: { kiorexPatientRef: "kxp_1", name: "x" } })).toBe(false);
    expect(v({ ...ok, patient: { sub: "passport-sub" } })).toBe(false);
    const { referral: _r, ...noRef } = ok; expect(v(noRef)).toBe(false);
  });
  it("no schema carries a name, contact or clinical text field", () => {
    const keys = JSON.stringify(doc.components.schemas).match(/"([a-zA-Z]+)":\{/g) ?? [];
    for (const k of keys) expect(/"(patientName|fullName|phone|email|address|nationalId|dob|findings|impression|indication)"/.test(k), k).toBe(false);
  });
  it("the launch-locked flag radiology.partner_api is in the catalogue, default off by gate", () => {
    const f = (json("flags/catalogue.json").flags ?? json("flags/catalogue.json")).find((x: any) => x.key === "radiology.partner_api");
    expect(f.product).toBe("kiorly-radiology"); expect(f.launchLocked).toBe(true);
  });
});
