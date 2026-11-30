import { PUBLIC_TEST_ENDPOINT, PUBLIC_TEST_PROVIDER_ID, type PublicTestCase } from "../public-test";
import type { CourtCaseQuery, ProviderResult } from "../types";
import { resolvePortalInstitution } from "./portal-just/institutions";
import { PortalJustSoapProvider, type PortalJustSoapConfig } from "./portal-just-soap-provider";

/**
 * Plain-HTTP client for LOCAL tests with listed PUBLIC cases (see
 * ../public-test.ts). Same request, parsing and limits as the real provider.
 * A case that is not on the list is refused before any network access. The
 * HTTPS-only PortalJustSoapProvider keeps refusing HTTP.
 */
export class PublicHttpTestProvider extends PortalJustSoapProvider {
  override readonly id = PUBLIC_TEST_PROVIDER_ID;
  protected override readonly transport = "http_public_test" as const;
  private readonly allowed: ReadonlySet<string>;

  constructor(config: Omit<PortalJustSoapConfig, "endpoint" | "integrationApproved"> & { cases: PublicTestCase[] }) {
    const { cases, ...rest } = config;
    // The address is fixed here: configuration cannot point this client anywhere else.
    super({ ...rest, endpoint: PUBLIC_TEST_ENDPOINT, integrationApproved: false });
    this.allowed = new Set(cases.map((c) => `${c.number}|${c.institution}`));
  }

  /** This mode has its own rules (the case list below and env.ts), not the production approval. */
  protected override connectionProblem() {
    return null;
  }

  override async fetchCase(query: CourtCaseQuery, signal?: AbortSignal): Promise<ProviderResult> {
    const institution = resolvePortalInstitution(query.courtName);
    if (!institution || !this.allowed.has(`${query.courtCaseNumber}|${institution}`)) {
      return { kind: "error", source: this.source(null), errorCode: "case_not_on_test_list" };
    }
    return super.fetchCase(query, signal);
  }
}
