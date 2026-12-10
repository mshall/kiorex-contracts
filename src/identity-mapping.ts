/**
 * Product identity adoption (Universal Identity Framework, W3). Each product describes its own practitioner, organization,
 * facility and branch records in one shape, and asks the canonical registry what they might be. Product ids stay
 * authoritative: nothing here writes, links or blocks, and every product keeps working when the registry is absent.
 */
export const IDENTITY_MAPPING_VERSION = "1";

export type IdentityProduct = "CLINIC" | "DENTAL" | "PHARMACY" | "LAB" | "RADIOLOGY";
export type IdentityKind = "PRACTITIONER" | "ORGANIZATION" | "FACILITY" | "BRANCH";

export interface IdentityLicence { authority: string; number: string; validTo?: string }

export interface LocalIdentityRecord {
  contractVersion: typeof IDENTITY_MAPPING_VERSION;
  product: IdentityProduct;
  kind: IdentityKind;
  localOrgId: string;
  localId: string;
  market: string;
  nameEn?: string;
  nameAr?: string;
  /** Issuer-namespaced registrations only. National ids, phones and emails never travel in this record. */
  licences: IdentityLicence[];
  account?: { issuer: string; subject: string };
  parentLocalId?: string;
  /** Profession or facility type, as the product holds it. */
  classification?: string;
}

export interface RegistryMatch { canonicalId: string; status: "DRAFT" | "VERIFIED" | "SUSPENDED"; matchedBy: "LICENCE" | "ACCOUNT" }

/** Implemented by the product against the registry. Must match only on (market, authority, number) or the account subject, never on name, phone or email. */
export type RegistryResolver = (record: LocalIdentityRecord) => Promise<RegistryMatch[]>;

export type MappingReason = "REGISTRY_UNCONFIGURED" | "REGISTRY_UNAVAILABLE" | "NO_MATCH_KEY" | "NO_MATCH" | "MULTIPLE_MATCHES" | "ONE_MATCH";

export interface MappingProposal {
  key: string;
  product: IdentityProduct;
  kind: IdentityKind;
  /** CANDIDATE is a suggestion for the registry's governed linking; this module never produces a link. */
  state: "UNMAPPED" | "CANDIDATE" | "CONFLICT";
  reason: MappingReason;
  canonicalId?: string;
  registryStatus?: RegistryMatch["status"];
}

export interface MappingReport {
  contractVersion: typeof IDENTITY_MAPPING_VERSION;
  dryRun: true;
  total: number;
  counts: Partial<Record<MappingReason, number>>;
  proposals: MappingProposal[];
  /** Local records of one kind that share a registration: a person should review them. */
  duplicates: string[][];
}

export const mappingKey = (r: Pick<LocalIdentityRecord, "product" | "localOrgId" | "kind" | "localId">): string =>
  [r.product, r.localOrgId, r.kind, r.localId].map(encodeURIComponent).join(":");

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const squash = (s: string) => s.normalize("NFKC").replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) & 0xf)).replace(/\s+/g, "").toUpperCase();

export const licenceKey = (market: string, l: IdentityLicence): string => [market, l.authority, l.number].map(squash).join("|");

/** Drops blank registrations so adapters can pass nullable columns straight through. */
export const licences = (authority: string, number: string | null | undefined, validTo?: Date | string | null): IdentityLicence[] => {
  if (!number?.trim()) return [];
  const iso = validTo instanceof Date ? validTo.toISOString().slice(0, 10) : validTo ?? undefined;
  return [{ authority, number: number.trim(), ...(iso ? { validTo: iso } : {}) }];
};

/** Standalone-safe: an absent, failing or slow registry gives UNMAPPED, never an error. */
export async function proposeMapping(record: LocalIdentityRecord, resolver?: RegistryResolver, timeoutMs = 2000): Promise<MappingProposal> {
  const base = { key: mappingKey(record), product: record.product, kind: record.kind };
  const unmapped = (reason: MappingReason): MappingProposal => ({ ...base, state: "UNMAPPED", reason });
  if (!record.licences.length && !record.account) return unmapped("NO_MATCH_KEY");
  if (!resolver) return unmapped("REGISTRY_UNCONFIGURED");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let matches: RegistryMatch[];
  try {
    matches = await Promise.race([
      resolver(record),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), timeoutMs); }),
    ]);
  } catch {
    return unmapped("REGISTRY_UNAVAILABLE");
  } finally {
    clearTimeout(timer);
  }
  const ids = new Set(matches.map((m) => m.canonicalId));
  if (!ids.size) return unmapped("NO_MATCH");
  if (ids.size > 1) return { ...base, state: "CONFLICT", reason: "MULTIPLE_MATCHES" };
  const m = matches[0]!;
  return { ...base, state: "CANDIDATE", reason: "ONE_MATCH", canonicalId: m.canonicalId, registryStatus: m.status };
}

/** Read-only report. It carries mapping keys and counts only: no names and no registration numbers. */
export async function dryRunMapping(records: LocalIdentityRecord[], resolver?: RegistryResolver, timeoutMs = 2000): Promise<MappingReport> {
  const proposals: MappingProposal[] = [];
  let down = false;
  // ponytail: one lookup at a time; batch the resolver if a tenant ever has thousands of records.
  for (const r of records) {
    // After the first failure stop calling a dead registry.
    const p = await proposeMapping(r, down ? async () => { throw new Error("down"); } : resolver, timeoutMs);
    down ||= p.reason === "REGISTRY_UNAVAILABLE";
    proposals.push(p);
  }
  const counts: MappingReport["counts"] = {};
  for (const p of proposals) counts[p.reason] = (counts[p.reason] ?? 0) + 1;
  const groups = new Map<string, Set<string>>();
  for (const r of records) {
    for (const l of r.licences) {
      const k = `${r.kind}|${licenceKey(r.market, l)}`;
      groups.set(k, (groups.get(k) ?? new Set()).add(mappingKey(r)));
    }
  }
  const duplicates = [...groups.values()].filter((g) => g.size > 1).map((g) => [...g].sort());
  return { contractVersion: IDENTITY_MAPPING_VERSION, dryRun: true, total: records.length, counts, proposals, duplicates };
}

/**
 * Authority codes for registrations the products hold without naming the issuer. A convention, UNVERIFIED against the
 * registry's own codes: confirm before linking. Where a product records the issuer (credential registers), use that.
 */
export const assumedAuthority = {
  syndicate: (market: string, profession: string) => `${market}_${profession}_SYNDICATE`,
  facility: (market: string) => `${market}_FACILITY_LICENCE`,
  tax: (market: string) => `${market}_TAX_REGISTRATION`,
};
