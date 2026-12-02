import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  COMMS_CHANNELS, COMMS_ERROR_CODES, COMMS_FAILURE_CODES, COMMS_PURPOSES, CONTRACTS_VERSION, FLAG_CATALOGUE, commsIdempotencyKey, plannedChain, purposeOf,
  requiresLocalFallback, signControlPlaneRequest, validateCommunicationRequest, validateEvent, validateOptOutRequest, verifyControlPlaneRequest,
} from "../src/index.js";
const json = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const NOW = Date.parse("2027-03-04T09:00:00.000Z");
const base = () => ({
  idempotencyKey: "appt_01JF9B:reminder:24h", orgId: "org_1", purpose: "APPOINTMENT_REMINDER", templateKey: "clinic.appointment_reminder", locale: "ar",
  recipient: { ref: "pat_1", kind: "PATIENT", phone: "+201001234567" }, variables: { time: "10:30", clinic: "Al Nour" }, consent: { basis: "TRANSACTIONAL" },
  expiresAt: "2027-03-05T10:30:00.000Z",
});

describe("single communication layer 1.28.0 (ADR-101, additive)", () => {
  it("version", () => { expect(CONTRACTS_VERSION).toMatch(/^1\.(28|29|30|31|32)\.\d+$/); expect(json("package.json").version).toMatch(/^1\.(28|29|30|31|32)\./); });

  it("purpose catalogue: unique codes, chains inside the channel list, SAFETY needs a local fallback, MARKETING never fails over", () => {
    const codes = COMMS_PURPOSES.map((p) => p.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const p of COMMS_PURPOSES) {
      expect(p.chain.length).toBeGreaterThan(0);
      for (const c of p.chain) expect(COMMS_CHANNELS).toContain(c);
      if (p.class === "MARKETING") { expect(p.chain.length).toBe(1); expect(p.consent).toBe("OPT_IN_REQUIRED"); }
      expect(p.localFallbackRequired).toBe(p.class === "SAFETY");
    }
    expect(requiresLocalFallback("SAFETY_ALERT")).toBe(true);
    expect(requiresLocalFallback("OTP")).toBe(false);
    expect(purposeOf("OTP")!.chain).toEqual(["WHATSAPP", "SMS"]);
    expect(purposeOf("RECEIPT")!.chain[0]).toBe("EMAIL");
  });

  it("a valid request passes; schema and catalogue rules refuse the rest with closed codes and value-free messages", () => {
    expect(validateCommunicationRequest(base(), { product: "kiorly-clinic", now: NOW })).toEqual({ valid: true, errors: [] });
    const bad = validateCommunicationRequest({ ...base(), recipient: { ref: "pat_1", kind: "PATIENT", phone: "01001234567" } }, { now: NOW });
    expect(bad.code).toBe("VALIDATION_FAILED");
    expect(bad.errors.join(" ")).not.toContain("01001234567");
    expect(validateCommunicationRequest({ ...base(), body: "free text" }, { now: NOW }).code).toBe("VALIDATION_FAILED");
    expect(validateCommunicationRequest({ ...base(), purpose: "RESULT_READY" }, { product: "kiorly-pharmacy", now: NOW }).code).toBe("PURPOSE_NOT_ALLOWED");
    expect(validateCommunicationRequest({ ...base(), channels: ["EMAIL"] }, { now: NOW }).code).toBe("CHANNEL_NOT_ALLOWED");
    expect(validateCommunicationRequest({ ...base(), purpose: "MARKETING", templateKey: "clinic.campaign" }, { now: NOW }).code).toBe("CONSENT_REQUIRED");
    expect(validateCommunicationRequest({ ...base(), purpose: "SAFETY_ALERT", recipient: { ref: "u1", kind: "STAFF", phone: "+201001234567" } }, { now: NOW }).code).toBe("CONSENT_REQUIRED");
    expect(validateCommunicationRequest({ ...base(), recipient: { ref: "pat_1", kind: "PATIENT" } }, { now: NOW }).code).toBe("RECIPIENT_UNREACHABLE");
    expect(validateCommunicationRequest({ ...base(), expiresAt: "2027-03-01T00:00:00.000Z" }, { now: NOW }).code).toBe("EXPIRED");
    expect(validateCommunicationRequest({ ...base(), variables: { "bad key": "x" } }, { now: NOW }).code).toBe("VALIDATION_FAILED");
    expect(validateCommunicationRequest({ ...base(), idempotencyKey: "short" }, { now: NOW }).code).toBe("VALIDATION_FAILED");
  });

  it("planned chain: request restriction, then recipient preference inside the chain, MARKETING one channel", () => {
    expect(plannedChain("OTP")).toEqual(["WHATSAPP", "SMS"]);
    expect(plannedChain("OTP", { preferred: ["SMS", "EMAIL"] })).toEqual(["SMS", "WHATSAPP"]);
    expect(plannedChain("RESULT_READY", { channels: ["SMS", "PUSH"] })).toEqual(["SMS", "PUSH"]);
    expect(plannedChain("MARKETING", { channels: ["WHATSAPP"] })).toEqual(["WHATSAPP"]);
    expect(plannedChain("NOPE")).toEqual([]);
    expect(commsIdempotencyKey("appt 1", "reminder", 24)).toBe("appt_1:reminder:24");
  });

  it("opt-out request validates", () => {
    expect(validateOptOutRequest({ orgId: "org_1", recipient: { ref: "pat_1" }, channel: "ALL", scope: "MARKETING", source: "PRODUCT" }).valid).toBe(true);
    expect(validateOptOutRequest({ orgId: "org_1", recipient: { ref: "pat_1" }, channel: "FAX", scope: "MARKETING", source: "PRODUCT" }).valid).toBe(false);
  });

  it("five events: examples validate, required fields enforced, no contact data or text accepted, personal-looking variable keys refused", () => {
    for (const t of ["CommunicationRequested", "CommunicationDelivered", "CommunicationRead", "CommunicationFailed", "CommunicationOptOutRecorded"]) {
      const ex = json(`events/examples/${t}.example.json`);
      expect(validateEvent(t, ex).valid, t).toBe(true);
      expect(validateEvent(t, { ...ex, data: { ...ex.data, phone: "+201001234567" } }).valid, `${t} phone`).toBe(false);
    }
    const req = json("events/examples/CommunicationRequested.example.json");
    for (const k of ["idempotencyKey", "orgId", "purpose", "templateKey", "recipientRef", "recipientKind", "consentBasis"]) {
      const { [k]: _o, ...rest } = req.data;
      expect(validateEvent("CommunicationRequested", { ...req, data: rest }).valid, `without ${k}`).toBe(false);
    }
    for (const key of ["patientName", "phone", "resultValue", "drugName", "notes", "messageText"]) expect(validateEvent("CommunicationRequested", { ...req, data: { ...req.data, variables: { [key]: "x" } } }).valid, key).toBe(false);
    const failed = json("events/examples/CommunicationFailed.example.json");
    expect(validateEvent("CommunicationFailed", { ...failed, data: { ...failed.data, failureCode: "MAYBE" } }).valid).toBe(false);
    for (const c of COMMS_FAILURE_CODES) expect(validateEvent("CommunicationFailed", { ...failed, data: { ...failed.data, failureCode: c } }).valid, c).toBe(true);
  });

  it("OpenAPI: operations, product-key HMAC on every path, closed error catalogue, product webhooks", () => {
    const spec = json("openapi/kiorex-communications.v1.openapi.json");
    const ops = Object.values<any>(spec.paths).flatMap((i) => Object.values<any>(i)).map((o) => o.operationId);
    expect(ops).toEqual(expect.arrayContaining(["commsCreateRequest", "commsGetRequest", "commsGetRequestByKey", "commsCancelRequest", "commsRecordOptOut", "commsListPurposes", "commsGetUsage"]));
    for (const item of Object.values<any>(spec.paths)) for (const op of Object.values<any>(item)) expect(op.parameters.map((p: any) => p.$ref ?? p.name)).toEqual(expect.arrayContaining(["#/components/parameters/ProductKey", "#/components/parameters/Signature"]));
    expect(Object.keys(spec.webhooks)).toEqual(["communicationStatus", "communicationReply", "recipientLookup"]);
    expect(spec.components.schemas.Error.properties.code.enum).toEqual(Object.keys(COMMS_ERROR_CODES));
    for (const [code, e] of Object.entries(COMMS_ERROR_CODES)) expect([400, 401, 403, 404, 409, 413, 422, 429, 503], code).toContain(e.http);
    expect(spec.components.schemas.CommunicationRequest.properties).not.toHaveProperty("body");
  });

  it("signing is the existing product-key scheme (no new crypto): sign and verify round trip, tamper fails", () => {
    const body = JSON.stringify(base());
    const s = signControlPlaneRequest({ productKey: "pk_clinic", productSecret: "s3cret", method: "POST", path: "/api/v1/comms/v1/requests", body, timestamp: NOW, nonce: "n_0123456789abcdef" });
    expect(s.headers["X-Kiorex-Product-Key"]).toBe("pk_clinic");
    expect(Object.keys(s.headers)).not.toContain("X-Kiorly-Client-Secret");
    expect(verifyControlPlaneRequest({ headers: s.headers, method: "POST", path: "/api/v1/comms/v1/requests?x=1", body, secret: "s3cret", now: NOW }).ok).toBe(true);
    expect(verifyControlPlaneRequest({ headers: s.headers, method: "POST", path: "/api/v1/comms/v1/requests", body: body + " ", secret: "s3cret", now: NOW }).ok).toBe(false);
  });

  it("six flags, all launch-locked (effective OFF), product flags depend on the ingress flag", () => {
    const keys = ["kiorex.comms_ingress", "clinic.comms_via_hub", "pharmacy.comms_via_hub", "lab.comms_via_hub", "radiology.comms_via_hub", "dental.comms_via_hub"];
    for (const k of keys) {
      const f = FLAG_CATALOGUE.find((x) => x.key === k);
      expect(f, k).toBeTruthy();
      expect(f!.launchLocked, k).toBe(true);
      if (k !== "kiorex.comms_ingress") expect(f!.dependsOn as readonly string[], k).toContain("kiorex.comms_ingress");
    }
  });

  it("1.27 payloads still validate", () => { expect(validateEvent("PrescriptionIssued", json("events/examples/PrescriptionIssued.example.json")).valid).toBe(true); });
});

describe("1.32.0 supplier purpose (additive)", () => {
  it("SUPPLIER_ORDER: e-mail then WhatsApp, supplier recipients, never for patients' products that have no suppliers", () => {
    const p = purposeOf("SUPPLIER_ORDER")!;
    expect(p.chain).toEqual(["EMAIL", "WHATSAPP"]);
    expect(p.products).toEqual(["kiorly-pharmacy", "kiorly-lab", "kiorly-dental"]);
    const r = { idempotencyKey: "po_01JF9B:send:1", orgId: "org_1", purpose: "SUPPLIER_ORDER", templateKey: "pharmacy.purchase_order", recipient: { ref: "sup_1", kind: "SUPPLIER", email: "orders@example.com" }, variables: { poNumber: "PO-1042" }, consent: { basis: "TRANSACTIONAL" } };
    expect(validateCommunicationRequest(r, { product: "kiorly-pharmacy", now: NOW })).toEqual({ valid: true, errors: [] });
    expect(validateCommunicationRequest(r, { product: "kiorly-clinic", now: NOW }).code).toBe("PURPOSE_NOT_ALLOWED");
  });
});
