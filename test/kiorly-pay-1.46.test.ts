import { describe, expect, it } from "vitest";
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import { CONTRACTS_VERSION, EVENT_SCHEMAS } from "../src/index.js";
// @ts-expect-error plain ESM generator shared with the test
import { buildKiorlyPayOpenApi, ERROR_CODES, INTENT_STATUS } from "../scripts/kiorly-pay-openapi.mjs";

const json = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const spec = json("openapi/kiorly-pay.v1.openapi.json");

describe("1.46.0 (additive): Kiorly Pay product payment API and payment events", () => {
  it("version", () => { expect(CONTRACTS_VERSION).toMatch(/^1\.(4[6-9]|[5-9]\d)\./); });

  it("the committed OpenAPI equals the generator output (no drift)", () => {
    expect(spec).toEqual(JSON.parse(JSON.stringify(buildKiorlyPayOpenApi(spec.info["x-contracts-version"]))));
  });

  it("base path, product-key HMAC security, unique operation ids, Idempotency-Key required on every mutating call", () => {
    expect(spec.servers[0].url).toBe("/api/v1/kiorly-pay/v1");
    expect(spec.components.securitySchemes.productKeyHmac.name).toBe("X-Kiorex-Product-Key");
    const ids: string[] = [];
    for (const [path, item] of Object.entries<any>(spec.paths)) for (const [method, op] of Object.entries<any>(item)) {
      ids.push(op.operationId);
      if (method !== "get") expect(op.parameters.find((p: any) => p.name === "Idempotency-Key")?.required, `${method} ${path}`).toBe(true);
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["listPaymentMethods", "createPaymentIntent", "getPaymentIntent", "confirmPaymentIntent", "capturePaymentIntent", "cancelPaymentIntent", "createRefund", "getRefund", "listSavedMethods", "deleteSavedMethod", "createPaymentLink"]));
  });

  it("schemas compile; amounts are integers; no provider field; actions and errors validate", () => {
    const ajv = new Ajv({ strict: false, allErrors: true }); addFormats(ajv);
    ajv.addSchema({ $id: "pay", components: spec.components });
    const v = (n: string) => ajv.getSchema(`pay#/components/schemas/${n}`)!;
    expect(v("Money")({ amountMinor: 15000, currency: "EGP" })).toBe(true);
    expect(v("Money")({ amountMinor: 150.5, currency: "EGP" })).toBe(false);
    expect(v("CreatePaymentIntentRequest")({ merchantRef: { product: "clinic", orgId: "o" }, subject: { type: "appointment", id: "a" }, amount: { amountMinor: 1, currency: "EGP" }, returnUrl: "https://x.test/r", provider: "paymob" })).toBe(false);
    expect(v("CheckoutAction")({ type: "cash_reference", reference: "123", amountMinor: 100, currency: "EGP", instructions: { en: "e", ar: "ع" } })).toBe(true);
    expect(v("CheckoutAction")({ type: "teleport" })).toBe(false);
    expect(v("Error")({ code: "IDEMPOTENCY_KEY_REUSED", message: "m" })).toBe(true);
    expect(JSON.stringify(spec)).not.toMatch(/paymob|fawry|stripe/i);
    expect(ERROR_CODES).toContain("AMOUNT_EXCEEDS_REFUNDABLE"); expect(INTENT_STATUS).toContain("UNKNOWN");
  });

  it("payment events: registered, examples validate, integer amounts, no payer or clinical fields, intent statuses match the API", () => {
    for (const t of ["PaymentIntentStatusChanged", "PaymentRefundStatusChanged"]) {
      const s = json(`events/${t}.schema.json`); const ex = json(`events/examples/${t}.example.json`);
      expect(EVENT_SCHEMAS).toHaveProperty(t);
      const ajv = new Ajv({ strict: false }); addFormats(ajv); ajv.addSchema(json("events/envelope.schema.json")); expect(ajv.validate(s, ex), JSON.stringify(ajv.errors)).toBe(true);
      const data = s.properties.data;
      expect(data.properties.amountMinor.type).toBe("integer"); expect(data.additionalProperties).toBe(false);
      expect(Object.keys(data.properties).join(",")).not.toMatch(/name|phone|email|address|diagnos|card|pan|token|provider/i);
    }
    expect(json("events/PaymentIntentStatusChanged.schema.json").properties.data.properties.status.enum).toEqual(INTENT_STATUS);
  });
});
