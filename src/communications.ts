/**
 * Single communication layer (ADR-101, contracts 1.28.0, additive). Products send one CommunicationRequest per logical message to the Kiorex hub
 * (POST /api/v1/comms/v1/requests, product-key HMAC) or emit CommunicationRequested through their outbox; the hub alone talks to SMS, WhatsApp,
 * e-mail and push providers. This module holds the purpose catalogue and closed code lists (generated from scripts/comms-defs.mjs), a request
 * validator and the helpers both sides need. The runtime client (signing, outbox, retries, breaker, callback verification) is `commsClient`
 * in @kiorex/engines.
 */
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type { ErrorObject } from "ajv";
import {
  COMMS_CHANNELS, COMMS_ERROR_CODES, COMMS_PURPOSES, COMMUNICATION_REQUEST_SCHEMA, OPT_OUT_REQUEST_SCHEMA,
} from "./generated/communications.js";

export * from "./generated/communications.js";
export type CommsChannel = (typeof COMMS_CHANNELS)[number];
export type CommsPurposeCode = (typeof COMMS_PURPOSES)[number]["code"];
export type CommsPurpose = (typeof COMMS_PURPOSES)[number];
export type CommsErrorCode = keyof typeof COMMS_ERROR_CODES;

const AjvCtor = ((Ajv2020 as unknown as { default?: typeof Ajv2020 }).default ?? Ajv2020) as typeof Ajv2020;
const addFormatsFn = ((addFormats as unknown as { default?: typeof addFormats }).default ?? addFormats) as typeof addFormats;
let compiled: { req: ReturnType<InstanceType<typeof AjvCtor>["compile"]>; opt: ReturnType<InstanceType<typeof AjvCtor>["compile"]> } | undefined;
function validators() {
  if (compiled) return compiled;
  const ajv = new AjvCtor({ allErrors: true, strict: true, strictTypes: false, useDefaults: false });
  addFormatsFn(ajv);
  compiled = { req: ajv.compile(COMMUNICATION_REQUEST_SCHEMA as object), opt: ajv.compile(OPT_OUT_REQUEST_SCHEMA as object) };
  return compiled;
}
/** Paths and keywords only, never values (a value can be a phone number). */
const fmt = (e: ErrorObject) => `${e.instancePath || "/"} ${e.keyword}`;

export const purposeOf = (code: string): CommsPurpose | undefined => COMMS_PURPOSES.find((p) => p.code === code);

export interface CommsCheck { valid: boolean; errors: string[]; code?: CommsErrorCode }

/**
 * Schema plus the catalogue rules a schema cannot express. Run by the client before queueing (fail fast) and by the hub at ingress.
 * `product` (optional) also checks the catalogue's product allow-list.
 */
export function validateCommunicationRequest(body: unknown, o: { product?: string; now?: number } = {}): CommsCheck {
  const v = validators().req;
  if (!v(body)) return { valid: false, errors: (v.errors ?? []).map(fmt), code: "VALIDATION_FAILED" };
  const r = body as { purpose: string; channels?: string[]; consent: { basis: string }; recipient: { phone?: string; email?: string; push?: unknown[]; contactRef?: string; subjectRef?: string }; notBefore?: string; expiresAt?: string };
  const p = purposeOf(r.purpose)!;
  if (o.product && !(p.products as readonly string[]).includes(o.product)) return { valid: false, errors: [`/purpose not allowed for ${o.product}`], code: "PURPOSE_NOT_ALLOWED" };
  const outside = (r.channels ?? []).filter((c) => !(p.chain as readonly string[]).includes(c));
  if (outside.length) return { valid: false, errors: outside.map((c) => `/channels ${c} outside the ${p.code} chain`), code: "CHANNEL_NOT_ALLOWED" };
  if (p.consent === "OPT_IN_REQUIRED" && r.consent.basis !== "OPTED_IN") return { valid: false, errors: ["/consent/basis must be OPTED_IN"], code: "CONSENT_REQUIRED" };
  if (p.class === "SAFETY" && r.consent.basis !== "SAFETY") return { valid: false, errors: ["/consent/basis must be SAFETY"], code: "CONSENT_REQUIRED" };
  const rc = r.recipient;
  if (!rc.phone && !rc.email && !(rc.push?.length) && !rc.contactRef && !rc.subjectRef) return { valid: false, errors: ["/recipient has no contact point, contactRef or subjectRef"], code: "RECIPIENT_UNREACHABLE" };
  const now = o.now ?? Date.now();
  if (r.expiresAt && (Date.parse(r.expiresAt) <= now || (r.notBefore && Date.parse(r.expiresAt) <= Date.parse(r.notBefore)))) return { valid: false, errors: ["/expiresAt in the past or before notBefore"], code: "EXPIRED" };
  return { valid: true, errors: [] };
}

export function validateOptOutRequest(body: unknown): CommsCheck {
  const v = validators().opt;
  return v(body) ? { valid: true, errors: [] } : { valid: false, errors: (v.errors ?? []).map(fmt), code: "VALIDATION_FAILED" };
}

/** Channels the hub may try, in order: the request restriction (already a subset), else the recipient preference re-ordered inside the chain, else the chain. MARKETING: one channel. */
export function plannedChain(purpose: string, o: { channels?: readonly string[]; preferred?: readonly string[] } = {}): CommsChannel[] {
  const p = purposeOf(purpose);
  if (!p) return [];
  const chain = [...p.chain] as CommsChannel[];
  let out: CommsChannel[];
  if (o.channels?.length) out = o.channels.filter((c): c is CommsChannel => (chain as string[]).includes(c));
  else if (o.preferred?.length) { const pref = o.preferred.filter((c): c is CommsChannel => (chain as string[]).includes(c)); out = [...pref, ...chain.filter((c) => !pref.includes(c))]; }
  else out = chain;
  return p.class === "MARKETING" ? out.slice(0, 1) : out;
}

/** Recommended idempotency key: stable per source fact, so a retried outbox row or a re-run scheduler never sends twice. */
export const commsIdempotencyKey = (...parts: Array<string | number>): string => parts.map((x) => String(x).replace(/[^A-Za-z0-9._-]/g, "_")).join(":").slice(0, 128);

/** True when the product MUST also raise its local in-app/staff-dashboard alert and must not wait on the hub (ADR-101 safety rule). */
export const requiresLocalFallback = (purpose: string): boolean => purposeOf(purpose)?.localFallbackRequired === true;
