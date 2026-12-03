// Builds openapi/kiorly-pay.v1.openapi.json: the Kiorly Pay PRODUCT payment API (1.46.0, WS1). Served by the orchestration core in kiorex-platform (WS2);
// the typed client is @kiorex/pay-contract/client (same shapes). Run: node scripts/kiorly-pay-openapi.mjs. test/kiorly-pay-1.46.test.ts fails on drift.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const INTENT_STATUS = ["REQUIRES_METHOD", "REQUIRES_ACTION", "PROCESSING", "AUTHORIZED", "SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED", "CANCELED", "FAILED", "UNKNOWN"];
export const REFUND_STATUS = ["REQUESTED", "SUBMITTED", "PENDING", "SUCCEEDED", "FAILED", "UNKNOWN"];
export const FAILURE_CLASSES = ["DEFINITIVE", "RETRYABLE", "UNKNOWN", "PENDING", "CUSTOMER_CANCEL", "AUTH_REQUIRED", "PROVIDER_UNAVAILABLE", "BUSINESS_REJECTION"];
export const METHOD_FAMILIES = ["card", "wallet", "cash_reference", "bank_transfer", "qr", "pos", "link", "instalments", "bnpl", "offline_cash", "corporate"];
// 1.47.0: aligned with the API WS2 serves in kiorex-platform (codes per HTTP status). 401 also carries the product-key guard codes (HMAC_* included).
export const ERROR_CODES_BY_STATUS = {
  400: ["IDEMPOTENCY_KEY_REQUIRED", "INVALID_AMOUNT", "UNSUPPORTED_CURRENCY", "INVALID_QUERY", "REFUND_EXCEEDS_CAPTURE", "PARTIAL_REFUND_NOT_SUPPORTED"],
  401: ["PRODUCT_KEY_REQUIRED", "UNKNOWN_PRODUCT_KEY", "NONCE_REUSED", "HMAC_*"],
  403: ["MERCHANT_SCOPE"],
  404: ["FEATURE_DISABLED", "PAYMENT_NOT_FOUND", "REFUND_NOT_FOUND"],
  409: ["IDEMPOTENCY_KEY_REUSED", "NOT_AUTHORIZED", "NOT_CANCELABLE", "NOT_REFUNDABLE", "DISPUTE_OPEN", "PROVIDER_LIFECYCLE", "ADAPTER_UNAVAILABLE", "PROVIDER_ACCOUNT_UNKNOWN"],
  422: ["MERCHANT_NOT_CONFIGURED", "MERCHANT_NOT_ACTIVE", "NO_ELIGIBLE_PROVIDER"],
};
export const ERROR_CODES = Object.values(ERROR_CODES_BY_STATUS).flat();
export const CHANNELS = ["web", "ios", "android", "pos"];
/** Method families the API accepts today (1.47.0). The catalogue in @kiorex/pay-contract lists more; they are added here when served. */
export const SERVED_FAMILIES = ["card", "wallet", "cash_reference", "bank_transfer", "qr", "bnpl", "pos"];

const ref = (n) => ({ $ref: `#/components/schemas/${n}` });
const str = (extra = {}) => ({ type: "string", ...extra });
const id = { type: "string", pattern: "^[A-Za-z0-9_.:-]{1,120}$" };
const plannedProp = (schema) => ({ ...schema, "x-kiorly-status": "planned", description: `${schema.description ? `${schema.description} ` : ""}Planned: not served yet; today the server strips it (no error), so do not rely on it.` });
const minor = { type: "integer", minimum: 0, description: "Integer minor units of the currency (ISO 4217 exponent; never a float)." };
const ts = { type: "string", format: "date-time" };
const instructions = { type: "object", required: ["en", "ar"], properties: { en: str(), ar: str() }, additionalProperties: false };
const json = (schema) => ({ "application/json": { schema } });
const err = (status) => ({ description: ERROR_CODES_BY_STATUS[status].join(", "), content: json(ref("Error")) });
const errors = { 400: err(400), 401: err(401), 403: err(403), 404: err(404) };
const idem = { name: "Idempotency-Key", in: "header", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_.:-]{8,120}$" }, description: "Required on every POST/DELETE (400 IDEMPOTENCY_KEY_REQUIRED). The same key with a different body is refused 409 IDEMPOTENCY_KEY_REUSED; the same key and body returns the first result." };
const orgQ = { name: "orgId", in: "query", required: true, schema: { type: "string", minLength: 1, maxLength: 128 }, description: "Organisation the caller acts for (checked against the product key scope: 403 MERCHANT_SCOPE)." };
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
  MerchantRef: { type: "object", required: ["orgId"], properties: { product: str({ minLength: 1, description: "Optional: the product-key signature already identifies the product; a different value is refused 403 MERCHANT_SCOPE." }), orgId: id, merchantId: id, branchId: id }, additionalProperties: false, description: "Pay resolves it to a MerchantAccount and then a ProviderAccount. Products never name a provider." },
  Subject: { type: "object", required: ["type", "id"], properties: { type: str({ pattern: "^[A-Za-z_]{2,40}$" }), id }, additionalProperties: false },
  MethodFamily: { enum: SERVED_FAMILIES, description: "Method family (1.47.0: a plain string; the object form of 1.46.0 was never served)." },
  CheckoutAction: action,
  AvailableMethod: { type: "object", required: ["method", "brandingRequired"], properties: { method: ref("MethodFamily"), brandingRequired: { type: "array", items: str(), description: "Catalogue ids whose scheme branding must be shown (Apple Pay, mada...); empty when none." } } },
  AvailableMethodsResponse: { type: "object", required: ["methods"], properties: { methods: { type: "array", items: ref("AvailableMethod") } } },
  CreatePaymentIntentRequest: { type: "object", required: ["merchantRef", "subject", "amount"], additionalProperties: false, properties: {
    merchantRef: ref("MerchantRef"), subject: ref("Subject"), amount: ref("Money"), captureMode: { enum: ["AUTO", "MANUAL"], default: "AUTO" },
    method: ref("MethodFamily"), country: { type: "string", pattern: "^[A-Z]{2}$" }, channel: { enum: CHANNELS },
    returnUrl: str({ format: "uri" }), metadata: { type: "object", maxProperties: 20, additionalProperties: str({ maxLength: 200 }), description: "Non-medical labels only (never diagnoses, prescriptions or test names)." },
    context: plannedProp({ enum: ["DEPOSIT", "CLINIC_INVOICE", "HOME_VISIT", "FRONT_DESK", "SAAS_INVOICE", "ORDER", "OTHER"] }), customerRef: plannedProp(id), expiresAt: plannedProp(ts) } },
  PaymentIntent: { type: "object", required: ["id", "status", "amount", "refundedMinor", "captureMode", "subject", "createdAt"], properties: {
    id, status: { enum: INTENT_STATUS }, amount: ref("Money"), refundedMinor: minor, captureMode: { enum: ["AUTO", "MANUAL"] }, subject: ref("Subject"),
    capturedMinor: minor, merchantRef: ref("MerchantRef"), updatedAt: ts,
    method: { anyOf: [ref("MethodFamily"), { type: "null" }] }, nextAction: { anyOf: [ref("CheckoutAction"), { type: "null" }], description: "Served today: redirect, pending, none. The other action types are part of the contract and arrive as methods are enabled." },
    attempts: { type: "array", description: "Attempt summary (no provider or account names).", items: { type: "object", required: ["seq", "operation", "state"], properties: { seq: { type: "integer", minimum: 1 }, operation: str(), state: str(), failureClass: { anyOf: [{ enum: FAILURE_CLASSES }, { type: "null" }] } } } },
    lastFailure: { type: "object", required: ["failureClass"], properties: { failureClass: { enum: FAILURE_CLASSES }, code: str(), message: instructions } }, createdAt: ts } },
  ConfirmPaymentIntentRequest: { type: "object", required: ["orgId", "method"], properties: { orgId: id, method: ref("MethodFamily"), channel: { enum: CHANNELS }, country: { type: "string", pattern: "^[A-Z]{2}$" } } },
  CaptureRequest: { type: "object", required: ["orgId"], properties: { orgId: id, amountMinor: { type: "integer", minimum: 1, description: "Absent = the full authorised amount." } } },
  CancelRequest: { type: "object", required: ["orgId"], properties: { orgId: id } },
  CreateRefundRequest: { type: "object", required: ["orgId", "reason"], properties: { orgId: id, amountMinor: { type: "integer", minimum: 1, description: "Absent = the full refundable amount. 400 PARTIAL_REFUND_NOT_SUPPORTED when the provider account cannot refund partially." }, reason: str({ minLength: 1, maxLength: 200 }) } },
  Refund: { type: "object", required: ["id", "paymentId", "amountMinor", "status"], properties: { id, paymentId: id, amountMinor: minor, status: { enum: REFUND_STATUS }, currency: ref("Currency"), reason: str(), createdAt: ts } },
  SavedMethod: { type: "object", required: ["id", "family", "status", "mitConsent"], properties: { id, family: ref("MethodFamily"), brand: str(), last4: str({ pattern: "^[0-9]{4}$" }), expiryMonth: { type: "integer", minimum: 1, maximum: 12 }, expiryYear: { type: "integer" }, status: { enum: ["ACTIVE", "REQUIRES_REAUTH", "EXPIRED", "REVOKED"] }, mitConsent: { type: "boolean" } } },
  CreatePaymentLinkRequest: { type: "object", required: ["merchantRef", "subject", "amount"], additionalProperties: false, properties: { merchantRef: ref("MerchantRef"), subject: ref("Subject"), amount: ref("Money"), captureMode: { enum: ["AUTO", "MANUAL"] }, context: { enum: ["DEPOSIT", "CLINIC_INVOICE", "HOME_VISIT", "FRONT_DESK", "SAAS_INVOICE", "ORDER", "OTHER"] }, method: ref("MethodFamily"), customerRef: id, returnUrl: str({ format: "uri" }), metadata: { type: "object", maxProperties: 20, additionalProperties: str({ maxLength: 200 }) }, expiresAt: ts, singleUse: { type: "boolean", default: true }, ttlSeconds: { type: "integer", minimum: 60, maximum: 604800 } } },
  PaymentLink: { type: "object", required: ["id", "intentId", "url", "qr", "expiresAt", "status"], properties: { id, intentId: id, url: str({ format: "uri" }), qr: { type: "object", required: ["kind", "content"], properties: { kind: { enum: ["PROVIDER", "LINK"] }, content: str() } }, expiresAt: ts, status: { enum: ["ACTIVE", "USED", "EXPIRED", "CANCELED"] } } },
  Error: { type: "object", required: ["code"], properties: { code: str({ pattern: "^[A-Z][A-Z0-9_]{2,63}$", description: "Known codes: see x-error-codes on the operation responses and ERROR_CODES_BY_STATUS." }), message: str(), failureClass: { enum: FAILURE_CLASSES }, decisionId: str({ description: "NO_ELIGIBLE_PROVIDER: the routing decision to look up." }), candidates: { type: "array", description: "NO_ELIGIBLE_PROVIDER: per-candidate exclusion reasons; never account names.", items: { type: "object", properties: { reasons: { type: "array", items: str() } } } }, details: { type: "object" }, correlationId: str() } },
};

const op = (operationId, summary, extra) => ({ operationId, summary, tags: ["Kiorly Pay"], ...extra });
const post = (operationId, summary, body, ok, params = []) => op(operationId, summary, { parameters: [...params, idem, corr], requestBody: { required: true, content: json(ref(body)) }, responses: { 200: { description: "OK", content: json(ref(ok)) }, ...errors, 409: err(409), 422: err(422) } });
const get = (operationId, summary, ok, params = []) => op(operationId, summary, { parameters: [...params, corr], responses: { 200: { description: "OK", content: json(ok) }, ...errors } });
const planned = (o) => ({ ...o, "x-kiorly-status": "planned", description: "Planned: not served yet by kiorex-platform (404). Shape reserved so clients and the server converge." });

export function buildKiorlyPayOpenApi(version) {
  return {
    openapi: "3.1.0",
    info: { title: "Kiorly Pay product payment API", version: "1.0.0", "x-contracts-version": version,
      description: "The only way products (Kiorex marketplace, Clinic, Nurse, Pharmacy, Lab, Radiology, Dental, staff app) take payments. Owned by the Kiorly Pay orchestration core in kiorex-platform. Products send a merchant reference, a subject, an amount in integer minor units and a method family; they never name a provider or hold provider credentials. Fulfil only on SUCCEEDED (or AUTHORIZED with MANUAL capture) as returned by this API or the PaymentIntentStatusChanged event; never on a redirect return. Typed client: @kiorex/pay-contract/client." },
    servers: [{ url: "/api/v1/kiorly-pay/v1", description: "Relative to the Kiorex API origin (global prefix api/v1)" }],
    security: [{ productKeyHmac: [] }],
    tags: [{ name: "Kiorly Pay" }],
    paths: {
      "/methods": { get: get("listPaymentMethods", "Methods available for this organisation, market, currency and amount (capability registry)", ref("AvailableMethodsResponse"), [
        orgQ, { name: "country", in: "query", required: true, schema: { type: "string", pattern: "^[A-Z]{2}$" } }, { name: "currency", in: "query", required: true, schema: ref("Currency") },
        { name: "amountMinor", in: "query", required: true, schema: minor }, { name: "merchantId", in: "query", required: false, schema: id }]) },
      "/payment-intents": { post: post("createPaymentIntent", "Create a payment intent", "CreatePaymentIntentRequest", "PaymentIntent") },
      "/payment-intents/{intentId}": { get: get("getPaymentIntent", "Read a payment intent (the source of truth after any redirect or app resume)", ref("PaymentIntent"), [pathId("intentId"), orgQ]) },
      "/payment-intents/{intentId}/confirm": { post: post("confirmPaymentIntent", "Choose the method family and start the payment; returns the next action", "ConfirmPaymentIntentRequest", "PaymentIntent", [pathId("intentId")]) },
      "/payment-intents/{intentId}/capture": { post: post("capturePaymentIntent", "Capture an AUTHORIZED intent (all or part)", "CaptureRequest", "PaymentIntent", [pathId("intentId")]) },
      "/payment-intents/{intentId}/cancel": { post: post("cancelPaymentIntent", "Cancel (void an authorisation or abandon an unpaid intent)", "CancelRequest", "PaymentIntent", [pathId("intentId")]) },
      "/payment-intents/{intentId}/refunds": { post: post("createRefund", "Refund all or part of a captured payment (original provider and account)", "CreateRefundRequest", "Refund", [pathId("intentId")]) },
      "/refunds/{refundId}": { get: get("getRefund", "Read a refund", ref("Refund"), [pathId("refundId"), orgQ]) },
      "/saved-methods": { get: planned(get("listSavedMethods", "Saved methods of a customer for this product scope", { type: "object", required: ["items"], properties: { items: { type: "array", items: ref("SavedMethod") } } }, [orgQ, { name: "customerRef", in: "query", required: true, schema: id }])) },
      "/saved-methods/{savedMethodId}": { delete: planned(op("deleteSavedMethod", "Revoke a saved method (detaches the provider token)", { parameters: [pathId("savedMethodId"), orgQ, idem, corr], responses: { 200: { description: "OK", content: json(ref("SavedMethod")) }, ...errors } })) },
      "/payment-links": { post: planned(post("createPaymentLink", "Create a signed, amount-locked, expiring payment link (and its QR)", "CreatePaymentLinkRequest", "PaymentLink")) },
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
