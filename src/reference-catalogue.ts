/**
 * Reference catalogues feed (contracts 1.14.0, additive). The Kiorex platform holds the master national reference lists (medicines of the Egyptian Drug Authority, lab tests
 * based on LOINC) and publishes them as a signed, versioned, paged snapshot that Kiorly Pharmacy and Kiorly Lab PULL into read-only mirror tables. The feed carries NO tenant data
 * and no patient data; a product only ever reads it. See ADR-063 and kiorex-platform Docs/REFERENCE_CATALOGUES.md.
 *
 * Nothing in this file is catalogue CONTENT: it holds the shapes, the licence notice that LOINC requires, the search normaliser shared by every producer and consumer, and the signing helpers.
 */
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { signSnapshot, verifySnapshot } from "./hmac.js";

export const REFERENCE_CATALOGUE_KINDS = ["DRUG_EG", "LAB_LOINC"] as const;
export type ReferenceCatalogueKind = (typeof REFERENCE_CATALOGUE_KINDS)[number];

/** Path of the feed on the platform, below the global prefix. Signed like the flag snapshot (X-Kiorex-Product-Key, canonical request string; the secret is never sent). */
export const REFERENCE_FEED_PATH = "/api/v1/reference/v1";
export const REFERENCE_FEED_MAX_PAGE = 5000;
export const REFERENCE_FEED_DEFAULT_PAGE = 2000;

export const REFERENCE_LICENCE_CODES = [
  "EDA_PERMISSION_PENDING", // data is only ever loaded from a file the founder holds written permission for; the code says the permission record is not yet filed
  "EDA_WRITTEN_PERMISSION",
  "LOINC_LICENCE", // https://loinc.org/license/ (free, in perpetuity, notice required)
  "WHO_EDL_PERMISSION",
  "SUPPLIER_OWN_DATA",
  "TEST_FIXTURE", // synthetic rows used by automated tests only; the platform refuses to approve an import with this licence outside a test run
] as const;
export type ReferenceLicenceCode = (typeof REFERENCE_LICENCE_CODES)[number];

/** Wording quoted from the LOINC licence (https://loinc.org/license/, retrieved 28 Nov 2026). It must stay unchanged and be shown wherever LOINC content is shown, exported or downloaded. */
export const LOINC_REQUIRED_NOTICE =
  "This material contains content from LOINC (http://loinc.org). LOINC is copyright (c) Regenstrief Institute, Inc. and the Logical Observation Identifiers Names and Codes (LOINC) Committee and is available at no cost under the license at http://loinc.org/license. LOINC(R) is a registered United States trademark of Regenstrief Institute, Inc.";
export const LOINC_LICENCE_URL = "http://loinc.org/license";

/** Link to the official public search, used as a deep link (no data is copied from it). */
export const EDA_SEARCH_URL = "https://eservices.edaegypt.gov.eg/EDASearch/SearchRegDrugs.aspx";

export const REFERENCE_ITEM_STATUSES = ["ACTIVE", "WITHDRAWN"] as const;
export type ReferenceItemStatus = (typeof REFERENCE_ITEM_STATUSES)[number];

/** Typed payload of a medicine (kind DRUG_EG). Every field is optional except what the import validation requires; nothing is invented by the platform. */
export interface ReferenceDrugPayload {
  edaRegNo: string;
  tradeNameEn: string;
  tradeNameAr?: string | null;
  genericName?: string | null;
  strength?: string | null;
  strengthUnit?: string | null;
  dosageForm?: string | null;
  route?: string | null;
  packDetails?: string | null;
  packSize?: number | null;
  applicant?: string | null;
  manufacturer?: string | null;
  productType?: string | null;
  registrationStatus?: string | null;
  regDate?: string | null;
  regExpiry?: string | null;
  legalStatus?: string | null;
  storageCondition?: string | null;
  sourcePriceStatus?: string | null;
  atcCode?: string | null;
  gtin?: string | null;
  /** Only ever an uploaded value, always with its source and as-of date; never computed or defaulted. */
  publicPrice?: string | null;
  publicPriceAsOf?: string | null;
  publicPriceSource?: string | null;
}

/** Typed payload of a lab test (kind LAB_LOINC). */
export interface ReferenceLabTestPayload {
  loincNum: string;
  longCommonName: string;
  shortName?: string | null;
  component?: string | null;
  property?: string | null;
  timeAspect?: string | null;
  system?: string | null;
  scale?: string | null;
  method?: string | null;
  class?: string | null;
  exampleUcumUnits?: string | null;
  loincStatus?: string | null;
  versionFirstReleased?: string | null;
  versionLastChanged?: string | null;
  externalCopyrightNotice?: string | null;
  loincVersion?: string | null;
  nameAr?: string | null;
  componentAr?: string | null;
  systemAr?: string | null;
  arabicSource?: string | null;
  whoEdlCategory?: string | null;
}

export interface ReferenceFeedItem {
  itemKey: string;
  /** Per item version number (1, 2, ...). */
  version: number;
  status: ReferenceItemStatus;
  /** Registration number or LOINC code, as shown in the code column. */
  code: string;
  nameEn: string;
  nameAr: string | null;
  /** Snapshot sequence of the catalogue in which this version became current. */
  snapshotSeq: number;
  effectiveFrom: string;
  source: { name: string; asOf: string; licenceCode: ReferenceLicenceCode; sourceVersion: string | null };
  payload: ReferenceDrugPayload | ReferenceLabTestPayload;
}

export interface ReferenceCatalogueInfo {
  kind: ReferenceCatalogueKind;
  name: string;
  nameAr: string | null;
  licenceCode: ReferenceLicenceCode | null;
  /** Attribution line to show next to the data. For LOINC this contains the required notice. */
  attributionText: string;
  /** True when the licence permits exporting the list; the products never export the whole list regardless. */
  exportAllowed: boolean;
  snapshotSeq: number;
  asOf: string | null;
  sourceName: string | null;
  sourceVersion: string | null;
  itemCount: number;
}

export interface ReferenceFeedPage {
  contract: "kiorex.reference-feed.v1";
  kind: ReferenceCatalogueKind;
  catalogue: ReferenceCatalogueInfo;
  /** The `since` the caller asked for. Items with snapshotSeq greater than this are returned. */
  since: number;
  snapshotSeq: number;
  items: ReferenceFeedItem[];
  /** itemKey to pass as `after` for the next page; null on the last page. */
  nextAfter: string | null;
  generatedAt: string;
  /** base64url HMAC-SHA256 over the canonical JSON of the page without this field, keyed with the product secret. */
  signature?: string;
}

export const REFERENCE_FEED_SCHEMA = {
  $id: "https://contracts.kiorex.com/reference-feed.v1.json",
  type: "object",
  required: ["contract", "kind", "catalogue", "since", "snapshotSeq", "items", "nextAfter", "generatedAt"],
  additionalProperties: false,
  properties: {
    contract: { const: "kiorex.reference-feed.v1" },
    kind: { enum: [...REFERENCE_CATALOGUE_KINDS] },
    since: { type: "integer", minimum: 0 },
    snapshotSeq: { type: "integer", minimum: 0 },
    nextAfter: { type: ["string", "null"], maxLength: 200 },
    generatedAt: { type: "string", format: "date-time" },
    signature: { type: "string", maxLength: 200 },
    catalogue: {
      type: "object",
      required: ["kind", "name", "attributionText", "exportAllowed", "snapshotSeq", "itemCount"],
      additionalProperties: false,
      properties: {
        kind: { enum: [...REFERENCE_CATALOGUE_KINDS] },
        name: { type: "string", minLength: 1, maxLength: 200 },
        nameAr: { type: ["string", "null"], maxLength: 200 },
        licenceCode: { type: ["string", "null"], enum: [...REFERENCE_LICENCE_CODES, null] },
        attributionText: { type: "string", maxLength: 4000 },
        exportAllowed: { type: "boolean" },
        snapshotSeq: { type: "integer", minimum: 0 },
        asOf: { type: ["string", "null"] },
        sourceName: { type: ["string", "null"], maxLength: 300 },
        sourceVersion: { type: ["string", "null"], maxLength: 100 },
        itemCount: { type: "integer", minimum: 0 },
      },
    },
    items: {
      type: "array",
      maxItems: REFERENCE_FEED_MAX_PAGE,
      items: {
        type: "object",
        required: ["itemKey", "version", "status", "code", "nameEn", "nameAr", "snapshotSeq", "effectiveFrom", "source", "payload"],
        additionalProperties: false,
        properties: {
          itemKey: { type: "string", minLength: 1, maxLength: 200 },
          version: { type: "integer", minimum: 1 },
          status: { enum: [...REFERENCE_ITEM_STATUSES] },
          code: { type: "string", minLength: 1, maxLength: 200 },
          nameEn: { type: "string", minLength: 1, maxLength: 1000 },
          nameAr: { type: ["string", "null"], maxLength: 1000 },
          snapshotSeq: { type: "integer", minimum: 1 },
          effectiveFrom: { type: "string" },
          source: {
            type: "object",
            required: ["name", "asOf", "licenceCode", "sourceVersion"],
            additionalProperties: false,
            properties: {
              name: { type: "string", maxLength: 300 },
              asOf: { type: "string" },
              licenceCode: { enum: [...REFERENCE_LICENCE_CODES] },
              sourceVersion: { type: ["string", "null"], maxLength: 100 },
            },
          },
          payload: { type: "object" },
        },
      },
    },
  },
} as const;

let compiled: ((d: unknown) => boolean) & { errors?: unknown } | null = null;
/** Structural check of a feed page (Ajv, strict). Returns the list of problems; empty means valid. */
export function validateReferenceFeedPage(page: unknown): string[] {
  if (!compiled) {
    const ajv = new (Ajv as unknown as new (o: object) => { compile(s: object): typeof compiled & object })({ allErrors: true, strict: false });
    (addFormats as unknown as (a: unknown) => void)(ajv);
    compiled = ajv.compile(REFERENCE_FEED_SCHEMA as unknown as object) as never;
  }
  if (compiled!(page)) return [];
  return ((compiled as unknown as { errors?: Array<{ instancePath: string; message?: string }> }).errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`);
}

/** Producer side: signs a page with the product secret. */
export function signReferenceFeedPage(secret: string, page: Omit<ReferenceFeedPage, "signature">): ReferenceFeedPage {
  return { ...page, signature: signSnapshot(secret, page as unknown as Record<string, unknown>) };
}
/** Consumer side: true when the signature matches. A page with no or a wrong signature must be discarded. */
export function verifyReferenceFeedPage(secret: string, page: ReferenceFeedPage): boolean {
  return verifySnapshot(secret, page as unknown as Record<string, unknown> & { signature?: string });
}

// ---------------------------------------------------------------------------------------------
// Search normalisation (one implementation for the platform, Pharmacy and Lab)
// ---------------------------------------------------------------------------------------------

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const EXT_ARABIC_INDIC = "۰۱۲۳۴۵۶۷۸۹";
/**
 * Lower-case, NFKC, Arabic-Indic digits to Western digits, strip Arabic diacritics (tashkeel) and tatweel, unify alef forms to bare alef, alef maqsura to ya, ta marbuta to ha,
 * collapse every run of non letter/digit characters to a single space. Used on write (searchText) and on every query.
 */
export function normaliseSearchText(input: string | null | undefined): string {
  if (!input) return "";
  let s = String(input).normalize("NFKC").toLowerCase();
  s = s.replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d))).replace(/[۰-۹]/g, (d) => String(EXT_ARABIC_INDIC.indexOf(d)));
  s = s.replace(/[ً-ٰٟۖ-ۭـ]/g, "");
  s = s.replace(/[إأآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
  s = s.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return s;
}

// ---------------------------------------------------------------------------------------------
// Check digits
// ---------------------------------------------------------------------------------------------

/** GS1 check digit for GTIN-8, 12, 13 and 14. */
export function isValidGtin(gtin: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(gtin)) return false;
  const d = gtin.split("").map(Number);
  const check = d.pop()!;
  let sum = 0;
  d.reverse().forEach((n, i) => { sum += n * (i % 2 === 0 ? 3 : 1); });
  return (10 - (sum % 10)) % 10 === check;
}

/** LOINC check digit (mod 10, Luhn style over the digits before the hyphen). `2345-7` is valid, `2345-8` is not. */
export function isValidLoincNum(code: string): boolean {
  const m = /^(\d{1,7})-(\d)$/.exec(code);
  if (!m) return false;
  const digits = m[1]!.split("").reverse().map(Number);
  // LOINC: take the odd-position digits (from the right, 1st, 3rd...), form a number, double it, then add the even-position digits; the check digit completes to a multiple of 10
  const odd = Number(digits.filter((_, i) => i % 2 === 0).reverse().join("")) * 2;
  const oddDigits = String(odd).split("").map(Number);
  const even = digits.filter((_, i) => i % 2 === 1);
  const sum = [...oddDigits, ...even].reduce((a, b) => a + b, 0);
  return (10 - (sum % 10)) % 10 === Number(m[2]);
}
