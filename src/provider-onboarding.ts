/**
 * Provider onboarding and credentialing (contracts 1.72.0, additive): the canonical domain enums and schema (OB-04), the country policy packs as versioned data
 * with a lookup that FAILS CLOSED for an unknown market (OB-02), and pack validation. Events are in events/ (OB-05); the API in
 * openapi/kiorex-provider-onboarding.v1.openapi.json. Shapes only: no product logic, no PHI.
 */
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { PROVIDER_POLICY_PACKS, PROVIDER_POLICY_PACK_SCHEMA, PROVIDER_DOMAIN_SCHEMA } from "./generated/provider-onboarding.js";

export * from "./generated/provider-onboarding.js";
export type ProviderPolicyPackData = (typeof PROVIDER_POLICY_PACKS)[keyof typeof PROVIDER_POLICY_PACKS];
export type ProviderVertical = (typeof import("./generated/provider-onboarding.js").PROVIDER_VERTICALS)[number];
export type ProviderApplicationStatus = (typeof import("./generated/provider-onboarding.js").PROVIDER_APPLICATION_STATUSES)[number];
export type ProviderActivationGate = (typeof import("./generated/provider-onboarding.js").PROVIDER_ACTIVATION_GATES)[number];

/** The policy pack of a market, or null: a market with no pack has NO onboarding (fail closed); never fall back to another market's pack. */
export function providerPolicyPack(market: string | null | undefined): ProviderPolicyPackData | null {
  const m = String(market ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(m) && Object.prototype.hasOwnProperty.call(PROVIDER_POLICY_PACKS, m) ? PROVIDER_POLICY_PACKS[m as keyof typeof PROVIDER_POLICY_PACKS] : null;
}
export const PROVIDER_POLICY_PACK_MARKETS = Object.keys(PROVIDER_POLICY_PACKS);

let packValidator: ((d: unknown) => boolean) & { errors?: Array<{ instancePath: string; message?: string }> | null } | null = null;
/** Validates a pack (for example one loaded from config before it is activated). Returns the problems; empty means valid. */
export function validateProviderPolicyPack(pack: unknown): string[] {
  if (!packValidator) {
    const ajv = new (Ajv2020 as unknown as new (o: object) => { compile(s: object): typeof packValidator & object })({ allErrors: true, strict: false });
    (addFormats as unknown as (a: unknown) => void)(ajv);
    packValidator = ajv.compile(PROVIDER_POLICY_PACK_SCHEMA as unknown as object) as never;
  }
  return packValidator!(pack) ? [] : (packValidator!.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`);
}

let domainAjv: { getSchema(ref: string): ((d: unknown) => boolean) & { errors?: Array<{ instancePath: string; message?: string }> | null } | undefined } | null = null;
/** Validates one domain object (`LegalEntity`, `Facility`, `ProviderApplication`, ...) against the canonical model. */
export function validateProviderDomain(entity: keyof typeof PROVIDER_DOMAIN_SCHEMA.$defs, value: unknown): string[] {
  if (!domainAjv) {
    const ajv = new (Ajv2020 as unknown as new (o: object) => { addSchema(s: object): unknown; getSchema(r: string): never })({ allErrors: true, strict: false });
    (addFormats as unknown as (a: unknown) => void)(ajv);
    ajv.addSchema(PROVIDER_DOMAIN_SCHEMA as unknown as object);
    domainAjv = ajv as never;
  }
  const v = domainAjv!.getSchema(`${PROVIDER_DOMAIN_SCHEMA.$id}#/$defs/${String(entity)}`);
  if (!v) return [`unknown entity ${String(entity)}`];
  return v(value) ? [] : (v.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`);
}
