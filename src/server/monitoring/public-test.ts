import { courtCaseNumber } from "@/lib/validation";
import { resolvePortalInstitution } from "./providers/portal-just/institutions";
import type { PortalInstitution } from "./providers/portal-just/institutions.generated";

/**
 * LOCAL PUBLIC-DATA TEST MODE (COURT_DATA_PROVIDER=portaljust_http_test).
 *
 * The portal's HTTPS address fails (error 525), so this mode uses its plain
 * HTTP address to try the app with real PUBLIC data. Over HTTP, anyone on the
 * path can read the request and change the answer, so it must never be used
 * for a client's case. Guards (env.ts, the provider, scheduler.ts, check-case.ts):
 *   - local only: APP_URL and SUPABASE_URL must be on this computer;
 *   - only the cases listed in PORTAL_PUBLIC_TEST_CASES are ever requested;
 *   - manual checks only; automatic checks and AI must be off;
 *   - real and simulated results are never mixed in one case.
 */
export const PUBLIC_TEST_PROVIDER_ID = "portaljust_http_test";
export const PUBLIC_TEST_ENDPOINT = "http://portalquery.just.ro/query.asmx";
export const PUBLIC_TEST_MAX_CASES = 10;

export type PublicTestCase = { number: string; institution: PortalInstitution };

/**
 * Format: "1234/3/2026@Tribunalul București;55/211/2026@Judecătoria Cluj-Napoca".
 * Returns null when empty, too long, or any entry is invalid: never a partial list.
 */
export function parsePublicTestCases(raw: string | undefined): PublicTestCase[] | null {
  const entries = (raw ?? "")
    .split(";")
    .map((e) => e.trim())
    .filter(Boolean);
  if (entries.length === 0 || entries.length > PUBLIC_TEST_MAX_CASES) return null;
  const cases: PublicTestCase[] = [];
  for (const entry of entries) {
    const at = entry.indexOf("@");
    if (at < 1) return null;
    const number = courtCaseNumber.safeParse(entry.slice(0, at));
    const institution = resolvePortalInstitution(entry.slice(at + 1));
    if (!number.success || !institution) return null;
    cases.push({ number: number.data, institution });
  }
  return cases;
}
