// Builds openapi/kiorly-pay.v1.openapi.json: the Kiorly Pay PRODUCT payment API (1.46.0, WS1). Served by the orchestration core in kiorex-platform (WS2);
// the typed client is @kiorex/pay-contract/client (same shapes). Run: node scripts/kiorly-pay-openapi.mjs. test/kiorly-pay-1.46.test.ts fails on drift.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const INTENT_STATUS = ["REQUIRES_METHOD", "REQUIRES_ACTION", "PROCESSING", "AUTHORIZED", "SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED", "CANCELED", "FAILED", "UNKNOWN"];
export const REFUND_STATUS = ["REQUESTED", "SUBMITTED", "PENDING", "SUCCEEDED", "FAILED", "UNKNOWN"];
export const FAILURE_CLASSES = ["DEFINITIVE", "RETRYABLE", "UNKNOWN", "PENDING", "CUSTOMER_CANCEL", "AUTH_REQUIRED", "PROVIDER_UNAVAILABLE", "BUSINESS_REJECTION"];
export const METHOD_FAMILIES = ["card", "wallet", "cash_reference", "bank_transfer", "qr", "pos", "link", "instalments", "bnpl", "offline_cash", "corporate"];
export const ERROR_CODES = ["VALIDATION_FAILED", "UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND", "IDEMPOTENCY_KEY_REUSED", "INVALID_STATE", "METHOD_UNAVAILABLE", "AMOUNT_EXCEEDS_REFUNDABLE", "CURRENCY_NOT_SUPPORTED", "PROVIDER_UNAVAILABLE", "RATE_LIMITED", "INTERNAL"];
export const CHANNELS = ["web", "ios", "android", "pos", "front_desk"];

const ref = (n) => ({ $ref: `#/components/schemas/${n}` });
const str = (extra = {}) => ({ type: "string", ...extra });
const id = { type: "string", minLength: 1, maxLength: 128 };
const minor = { type: "integer", minimum: 0, description: "Integer minor units of the currency (ISO 4217 exponent; never a float)." };
const ts = { type: "string", format: "date-time" };
const instructions = { type: "object", required: ["en", "ar"], properties: { en: str(), ar: str() }, additionalProperties: false };
const json = (schema) => ({ "application/json": { schema } });
const err = (desc) => ({ description: desc, content: json(ref("Error")) });
const errors = { 400: err("VALIDATION_FAILED"), 401: err("UNAUTHENTICATED (signature, timestamp or nonce)"), 403: err("FORBIDDEN (product or organisation scope)"), 429: err("RATE_LIMITED") };
const idem = { name: "Idempotency-Key", in: "header", required: true, schema: { type: "string", minLength: 8, maxLength: 255 }, description: "Required on every POST/DELETE. The same key with a different body is refused 409 IDEMPOTENCY_KEY_REUSED; the same key and body returns the first result." };
const corr = { name: "x-correlation-id", in: "header", required: false, schema: { type: "string", pattern: "^[A-Za-z0-9._:-]{8,128}$" } };
const pathId = (n) => ({ name: n, in: "path", required: true, schema: id });

const action = {
  description: "Standard checkout action (mandate section 24). Render it; never treat a redirect return as proof of payment: fetch the intent.",
  oneOf: [
    { type: "object", required: ["type", "url"], properties: { type: { const: "redirect" }, url: str({ format: "uri" }), method: { enum: ["GET", "POST"] }, fields: { type: "object", additionalProperties: str() }, expiresAt: ts } },
    { type: "object", required: ["type", "sdk", "payload"], properties: { type: { const: "mobile_sdk_init" }, sdk: str(), payload: { type: "object", additionalProperties: str() }, expiresAt: ts } },
    { type: "object", required: ["type", "clientSecret"], properties: { type: { const: "embedded" }, clientSecret: str(), publicKey: str(), scriptUrl: str(), expiresAt: ts } },
    { type: "object", required: ["type", "kind", "content"], properties: { type: { const: "qr" }, kind: { enum: ["PROVIDER", "LINK"] }, content: str(), expiresAt: ts } },
    { type: "object", required: ["type", "reference", "amountMinor", "currency", "instructions"], properties: { type: { const: "cash_reference" }, reference: str(), amountMinor: minor, currency: ref("Currency"), expiresAt: ts, instructions } },
    { type: "object", required: ["type", "reference", "amountMinor", "currency", "instructions"], properties: { type: { const: "bank_transfer" }, reference: str(), beneficiaryLabel: str(), accountMasked: str(), bankName: str(), amountMinor: minor, currency: ref("Currency"), expiresAt: ts, instructions } },
    { type: "object", required: ["type"], properties: { type: { const: "auth_challenge" }, url: str({ format: "uri" }), sdkPayload: { type: "object", additionalProperties: str() }, expiresAt: ts } },
    { type: "object", required: ["type", "terminalId"], properties: { type: { const: "terminal" }, terminalId: str(), displayMessage: instructions } },
    { type: "object", required: ["type", "pollAfterMs"], properties: { type: { const: "pending" }, pollAfterMs: { type: "integer", minimum: 0 }, instructions } },
    { type: "object", required: ["type"], properties: { type: { const: "none" } } },
  ],
  discriminator: { propertyName: "type" },
};

const schemas = {
  Currency: { type: "string", pattern: "^[A-Z]{3}$", description: "ISO 4217 code; unknown codes are refused (CURRENCY_NOT_SUPPORTED)." },
  Money: { type: "object", required: ["amountMinor", "currency"], properties: { amountMinor: minor, currency: ref("Currency") }, additionalProperties: false },
  MerchantRef: { type: "object", required: ["product", "orgId"], properties: { product: str({ minLength: 1 }), orgId: id, merchantId: id, branchId: id }, additionalProperties: false, description: "Pay resolves it to a MerchantAccount and then a ProviderAccount. Products never name a provider." },
  Subject: { type: "object", required: ["type", "id"], properties: { type: str({ pattern: "^[a-z][a-z0-9_]{1,40}$" }), id }, additionalProperties: false },
  MethodSelection: { type: "object", required: ["family"], properties: { family: { enum: METHOD_FAMILIES }, brandHint: str({ maxLength: 40 }) }, additionalProperties: false },
  CheckoutAction: action,
  AvailableMethod: { type: "object", required: ["family", "methodIds", "label", "brandingRequired", "supportsSaving", "supportsManualCapture"], properties: { family: { enum: METHOD_FAMILIES }, methodIds: { type: "array", items: str() }, label: instructions, brandingRequired: { type: "boolean" }, supportsSaving: { type: "boolean" }, supportsManualCapture: { type: "boolean" } } },
  AvailableMethodsResponse: { type: "object", required: ["methods", "unavailable"], properties: { methods: { type: "array", items: ref("AvailableMethod") }, unavailable: { type: "array", items: { type: "object", required: ["family", "reason"], properties: { family: { enum: METHOD_FAMILIES }, reason: str() } } } } },
  CreatePaymentIntentRequest: { type: "object", required: ["merchantRef", "subject", "amount", "returnUrl"], additionalProperties: false, properties: {
    merchantRef: ref("MerchantRef"), subject: ref("Subject"), amount: ref("Money"), captureMode: { enum: ["AUTO", "MANUAL"], default: "AUTO" },
    context: { enum: ["DEPOSIT", "CLINIC_INVOICE", "HOME_VISIT", "FRONT_DESK", "SAAS_INVOICE", "ORDER", "OTHER"] }, method: ref("MethodSelection"), customerRef: id,
    returnUrl: str({ format: "uri" }), metadata: { type: "object", maxProperties: 20, additionalProperties: str({ maxLength: 200 }), description: "Non-medical labels only (never diagnoses, prescriptions or test names)." }, expiresAt: ts } },
  PaymentIntent: { type: "object", required: ["id", "status", "amount", "capturedMinor", "refundedMinor", "captureMode", "merchantRef", "subject", "createdAt", "updatedAt"], properties: {
    id, status: { enum: INTENT_STATUS }, amount: ref("Money"), capturedMinor: minor, refundedMinor: minor, captureMode: { enum: ["AUTO", "MANUAL"] }, merchantRef: ref("MerchantRef"), subject: ref("Subject"),
    method: { type: "object", properties: { family: { enum: METHOD_FAMILIES }, methodId: str(), brand: str(), last4: str({ pattern: "^[0-9]{4}$" }) } }, nextAction: ref("CheckoutAction"),
    lastFailure: { type: "object", required: ["failureClass"], properties: { failureClass: { enum: FAILURE_CLASSES }, code: str(), message: instructions } }, createdAt: ts, updatedAt: ts } },
  ConfirmPaymentIntentRequest: { type: "object", required: ["method", "channel"], additionalProperties: false, properties: { method: ref("MethodSelection"), savedMethodId: id, channel: { enum: CHANNELS }, saveMethod: { type: "boolean" } } },
  CaptureRequest: { type: "object", additionalProperties: false, properties: { amountMinor: { type: "integer", minimum: 1 } } },
  CreateRefundRequest: { type: "object", required: ["amountMinor", "reason"], additionalProperties: false, properties: { amountMinor: { type: "integer", minimum: 1 }, reason: { enum: ["REQUESTED_BY_CUSTOMER", "DUPLICATE", "CANCELLED_SERVICE", "PARTIAL_SERVICE", "OTHER"] }, note: str({ maxLength: 500 }) } },
  Refund: { type: "object", required: ["id", "intentId", "status", "amount", "reason", "createdAt", "updatedAt"], properties: { id, intentId: id, status: { enum: REFUND_STATUS }, amount: ref("Money"), reason: str(), createdAt: ts, updatedAt: ts } },
  SavedMethod: { type: "object", required: ["id", "family", "status", "mitConsent"], properties: { id, family: { enum: METHOD_FAMILIES }, brand: str(), last4: str({ pattern: "^[0-9]{4}$" }), expiryMonth: { type: "integer", minimum: 1, maximum: 12 }, expiryYear: { type: "integer" }, status: { enum: ["ACTIVE", "REQUIRES_REAUTH", "EXPIRED", "REVOKED"] }, mitConsent: { type: "boolean" } } },
  CreatePaymentLinkRequest: { type: "object", required: ["merchantRef", "subject", "amount"], additionalProperties: false, properties: { merchantRef: ref("MerchantRef"), subject: ref("Subject"), amount: ref("Money"), captureMode: { enum: ["AUTO", "MANUAL"] }, context: { enum: ["DEPOSIT", "CLINIC_INVOICE", "HOME_VISIT", "FRONT_DESK", "SAAS_INVOICE", "ORDER", "OTHER"] }, method: ref("MethodSelection"), customerRef: id, returnUrl: str({ format: "uri" }), metadata: { type: "object", maxProperties: 20, additionalProperties: str({ maxLength: 200 }) }, expiresAt: ts, singleUse: { type: "boolean", default: true }, ttlSeconds: { type: "integer", minimum: 60, maximum: 604800 } } },
  PaymentLink: { type: "object", required: ["id", "intentId", "url", "qr", "expiresAt", "status"], properties: { id, intentId: id, url: str({ format: "uri" }), qr: { type: "object", required: ["kind", "content"], properties: { kind: { enum: ["PROVIDER", "LINK"] }, content: str() } }, expiresAt: ts, status: { enum: ["ACTIVE", "USED", "EXPIRED", "CANCELED"] } } },
  Error: { type: "object", required: ["code", "message"], properties: { code: { enum: ERROR_CODES }, message: str(), failureClass: { enum: FAILURE_CLASSES }, details: { type: "object" }, correlationId: str() } },
};

const op = (operationId, summary, extra) => ({ operationId, summary, tags: ["Kiorly Pay"], ...extra });
const post = (operationId, summary, body, ok, more = {}, params = []) => op(operationId, summary, { parameters: [...params, idem, corr], requestBody: { required: true, content: json(ref(body)) }, responses: { 200: { description: "OK", content: json(ref(ok)) }, ...errors, 409: err("IDEMPOTENCY_KEY_REUSED or INVALID_STATE"), ...more } });
const get = (operationId, summary, ok, params = []) => op(operationId, summary, { parameters: [...params, corr], responses: { 200: { description: "OK", content: json(ok.$ref ? ok : ok) }, ...errors, 404: err("NOT_FOUND") } });

export function buildKiorlyPayOpenApi(version) {
  return {
    openapi: "3.1.0",
    info: { title: "Kiorly Pay product payment API", version: "1.0.0", "x-contracts-version": version,
      description: "The only way products (Kiorex marketplace, Clinic, Nurse, Pharmacy, Lab, Radiology, Dental, staff app) take payments. Owned by the Kiorly Pay orchestration core in kiorex-platform. Products send a merchant reference, a subject, an amount in integer minor units and a method family; they never name a provider or hold provider credentials. Fulfil only on SUCCEEDED (or AUTHORIZED with MANUAL capture) as returned by this API or the PaymentIntentStatusChanged event; never on a redirect return. Typed client: @kiorex/pay-contract/client." },
    servers: [{ url: "/api/v1/kiorly-pay/v1", description: "Relative to the Kiorex API origin (global prefix api/v1)" }],
    security: [{ productKeyHmac: [] }],
    tags: [{ name: "Kiorly Pay" }],
    paths: {
      "/methods": { get: get("listPaymentMethods", "Methods available for this merchant, market, currency, amount and channel (capability registry)", ref("AvailableMethodsResponse"), [
        { name: "country", in: "query", required: true, schema: { type: "string", pattern: "^[A-Z]{2}$" } }, { name: "currency", in: "query", required: true, schema: ref("Currency") },
        { name: "amountMinor", in: "query", required: true, schema: minor }, { name: "product", in: "query", required: true, schema: str() }, { name: "orgId", in: "query", required: true, schema: id },
        { name: "merchantId", in: "query", required: false, schema: id }, { name: "channel", in: "query", required: true, schema: { enum: CHANNELS } }, { name: "purpose", in: "query", required: false, schema: str() }]) },
      "/payment-intents": { post: post("createPaymentIntent", "Create a payment intent", "CreatePaymentIntentRequest", "PaymentIntent", { 422: err("METHOD_UNAVAILABLE or CURRENCY_NOT_SUPPORTED") }) },
      "/payment-intents/{intentId}": { get: get("getPaymentIntent", "Read a payment intent (the source of truth after any redirect or app resume)", ref("PaymentIntent"), [pathId("intentId")]) },
      "/payment-intents/{intentId}/confirm": { post: post("confirmPaymentIntent", "Choose the method and start the payment; returns the next action", "ConfirmPaymentIntentRequest", "PaymentIntent", { 422: err("METHOD_UNAVAILABLE"), 503: err("PROVIDER_UNAVAILABLE (no eligible provider; nothing was charged)") }, [pathId("intentId")]) },
      "/payment-intents/{intentId}/capture": { post: post("capturePaymentIntent", "Capture an AUTHORIZED intent (all or part)", "CaptureRequest", "PaymentIntent", {}, [pathId("intentId")]) },
      "/payment-intents/{intentId}/cancel": { post: op("cancelPaymentIntent", "Cancel (void an authorisation or abandon an unpaid intent)", { parameters: [pathId("intentId"), idem, corr], responses: { 200: { description: "OK", content: json(ref("PaymentIntent")) }, ...errors, 409: err("INVALID_STATE") } }) },
      "/payment-intents/{intentId}/refunds": { post: post("createRefund", "Refund all or part of a captured payment (original provider and account)", "CreateRefundRequest", "Refund", { 422: err("AMOUNT_EXCEEDS_REFUNDABLE") }, [pathId("intentId")]) },
      "/refunds/{refundId}": { get: get("getRefund", "Read a refund", ref("Refund"), [pathId("refundId")]) },
      "/saved-methods": { get: get("listSavedMethods", "Saved methods of a customer for this product scope", { type: "object", required: ["items"], properties: { items: { type: "array", items: ref("SavedMethod") } } }, [{ name: "customerRef", in: "query", required: true, schema: id }, { name: "family", in: "query", required: false, schema: { enum: METHOD_FAMILIES } }]) },
      "/saved-methods/{savedMethodId}": { delete: op("deleteSavedMethod", "Revoke a saved method (detaches the provider token)", { parameters: [pathId("savedMethodId"), idem, corr], responses: { 200: { description: "OK", content: json(ref("SavedMethod")) }, ...errors, 404: err("NOT_FOUND") } }) },
      "/payment-links": { post: post("createPaymentLink", "Create a signed, amount-locked, expiring payment link (and its QR)", "CreatePaymentLinkRequest", "PaymentLink") },
    },
    components: {
      securitySchemes: { productKeyHmac: { type: "apiKey", in: "header", name: "X-Kiorex-Product-Key", description: "Product key plus X-Kiorly-Timestamp (unix ms, +/-5 min), X-Kiorly-Nonce (single use) and X-Kiorly-Signature = base64url(HMAC-SHA256(secret, TIMESTAMP\\nNONCE\\nMETHOD\\nPATH\\nsha256hex(BODY))). Sign with signControlPlaneRequest; PATH includes /api/v1/kiorly-pay/v1." } },
      schemas,
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const { readFileSync } = await import("node:fs");
  const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
  writeFileSync(join(root, "openapi/kiorly-pay.v1.openapi.json"), JSON.stringify(buildKiorlyPayOpenApi(version), null, 2) + "\n");
  console.log("generated openapi/kiorly-pay.v1.openapi.json");
}
