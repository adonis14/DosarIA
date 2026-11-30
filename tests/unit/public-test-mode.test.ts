import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicHttpTestProvider } from "@/server/monitoring/providers/public-http-test-provider";
import { PortalJustSoapProvider } from "@/server/monitoring/providers/portal-just-soap-provider";
import { parsePublicTestCases, PUBLIC_TEST_ENDPOINT } from "@/server/monitoring/public-test";

/* Local public-data test mode. Synthetic fixture and fake transport: no network. */

const FIXTURE = readFileSync("tests/fixtures/portal-just/cautare-dosare.synthetic.xml", "utf8");
const query = { courtCaseNumber: "1234/3/2026", courtName: "Tribunalul București", attempt: 0 };
const LIST = "1234/3/2026@Tribunalul București";

describe("approved case list", () => {
  it("accepts a number and a court the portal knows", () => {
    expect(parsePublicTestCases(`${LIST}; 55/211/2026@Judecătoria Cluj-Napoca ;`)).toEqual([
      { number: "1234/3/2026", institution: "TribunalulBUCURESTI" },
      { number: "55/211/2026", institution: "JudecatoriaCLUJNAPOCA" },
    ]);
  });

  it("rejects the whole list if any entry is invalid, and empty or long lists", () => {
    for (const raw of [undefined, "", " ; ", "1234/3/2026", "@Tribunalul București", "abc@Tribunalul București"]) {
      expect(parsePublicTestCases(raw), String(raw)).toBeNull();
    }
    expect(parsePublicTestCases(`${LIST};1/3/2026@Instanță inexistentă`)).toBeNull();
    expect(parsePublicTestCases(Array.from({ length: 11 }, (_, i) => `${i + 1}/3/2026@Tribunalul București`).join(";"))).toBeNull();
  });
});

describe("PublicHttpTestProvider", () => {
  const make = (fetchImpl: typeof fetch) =>
    new PublicHttpTestProvider({
      cases: parsePublicTestCases(LIST)!,
      minPollingIntervalMinutes: 15,
      timeoutMs: 1_000,
      minRequestGapMs: 0,
      fetchImpl,
    });

  it("never requests a case that is not listed (number AND court must match)", async () => {
    const f = vi.fn();
    const provider = make(f as unknown as typeof fetch);
    for (const q of [
      { ...query, courtCaseNumber: "1235/3/2026" },
      { ...query, courtCaseNumber: "1234/3/2026/a1" },
      { ...query, courtName: "Tribunalul Cluj" },
      { ...query, courtName: "Instanță inexistentă" },
    ]) {
      expect(await provider.fetchCase(q)).toMatchObject({ kind: "error", errorCode: "case_not_on_test_list" });
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("requests a listed case from the fixed address, labelled as an unsecured test, without naming the product", async () => {
    const f = vi.fn(async () => new Response(FIXTURE, { status: 200 }));
    const result = await make(f as unknown as typeof fetch).fetchCase(query);
    expect(result).toMatchObject({ kind: "ok", source: { provider: "portaljust_http_test", transport: "http_public_test" } });

    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(PUBLIC_TEST_ENDPOINT);
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe("soap-client/1.0");
    expect(JSON.stringify(init.headers)).not.toMatch(/dosaria|agora/i);
  });

  it("the normal provider still refuses HTTP, even when approved", async () => {
    const f = vi.fn();
    const normal = new PortalJustSoapProvider({
      endpoint: PUBLIC_TEST_ENDPOINT,
      integrationApproved: true,
      minPollingIntervalMinutes: 60,
      timeoutMs: 1_000,
      fetchImpl: f as unknown as typeof fetch,
    });
    expect(await normal.fetchCase(query)).toMatchObject({ kind: "error", errorCode: "insecure_transport_refused" });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("settings", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function load(overrides: Record<string, string>) {
    const base: Record<string, string> = {
      NODE_ENV: "production",
      APP_URL: "http://127.0.0.1:3200",
      SUPABASE_URL: "http://127.0.0.1:54321",
      SUPABASE_PUBLISHABLE_KEY: "synthetic-publishable-key-for-tests",
      COURT_DATA_PROVIDER: "portaljust_http_test",
      PORTAL_PUBLIC_TEST_CASES: LIST,
      SCHEDULED_CHECKS_ENABLED: "false",
      AI_PROVIDER_ENABLED: "false",
    };
    for (const [k, v] of Object.entries({ ...base, ...overrides })) vi.stubEnv(k, v);
    vi.resetModules();
    return (await import("@/lib/env")).serverEnv;
  }

  it("works on this computer with a valid list", async () => {
    const serverEnv = await load({});
    expect(serverEnv().COURT_DATA_PROVIDER).toBe("portaljust_http_test");
  });

  it.each([
    ["APP_URL", { APP_URL: "https://staging.example.com" }],
    ["SUPABASE_URL", { SUPABASE_URL: "https://project.example.com" }],
    ["PORTAL_PUBLIC_TEST_CASES", { PORTAL_PUBLIC_TEST_CASES: "" }],
    ["SCHEDULED_CHECKS_ENABLED", { SCHEDULED_CHECKS_ENABLED: "true", SCHEDULER_SECRET: "s".repeat(32) }],
    ["AI_PROVIDER_ENABLED", { AI_PROVIDER_ENABLED: "true" }],
  ])("refuses to run with an unsafe %s", async (name, overrides) => {
    const serverEnv = await load(overrides as Record<string, string>);
    expect(() => serverEnv()).toThrow(name);
  });
});
