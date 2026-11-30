import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/security/rate-limit";
import { getLatestCourtRecord } from "@/server/dal/events";
import { checkCaseForUpdates } from "@/server/monitoring/check-case";
import { MockCourtDataProvider } from "@/server/monitoring/providers/mock-provider";
import { PublicHttpTestProvider } from "@/server/monitoring/providers/public-http-test-provider";
import { parsePublicTestCases } from "@/server/monitoring/public-test";
import type { CourtDataProvider } from "@/server/monitoring/types";
import { contextFor } from "../helpers/context";
import { adminClient, buildWorld, type World } from "../helpers/world";

/* Public-data test mode against the local database. Synthetic fixture, fake transport: no network. */

const FIXTURE = readFileSync("tests/fixtures/portal-just/cautare-dosare.synthetic.xml", "utf8");
let w: World;

beforeAll(async () => {
  w = await buildWorld();
});
beforeEach(() => resetRateLimits());

async function newCase(number: string, owner = w.lawyerA1, organizationId = w.orgA) {
  const { data, error } = await owner.client
    .from("cases")
    .insert({
      organization_id: organizationId,
      court_case_number: number,
      court_name: "Tribunalul București",
      title: "Dosar de test (sintetic)",
      matter_type: "civil",
      assigned_user_id: owner.id,
      created_by: owner.id,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

function testProvider() {
  const fetchImpl = vi.fn(async () => new Response(FIXTURE, { status: 200 }));
  const provider = new PublicHttpTestProvider({
    cases: parsePublicTestCases("1234/3/2026@Tribunalul București")!,
    minPollingIntervalMinutes: 0,
    timeoutMs: 1_000,
    minRequestGapMs: 0,
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  return { provider, fetchImpl };
}

const mock = () => new MockCourtDataProvider({ anchorDate: "2026-12-12", latencyMs: 0 });
const snapshots = async (caseId: string) =>
  (await adminClient().from("case_snapshots").select("provider").eq("case_id", caseId)).data!.map((s) => s.provider);

describe("public-data test mode", () => {
  it("saves and shows a listed case's record, only to people who can read the case, without party names", async () => {
    // Firm B: firm A's fixture already has this case number.
    const caseId = await newCase("1234/3/2026", w.lawyerB1, w.orgB);
    const ctx = await contextFor(w.lawyerB1.client, w.orgB);
    expect(await getLatestCourtRecord(ctx, caseId)).toBeNull();

    const { provider } = testProvider();
    const r = await checkCaseForUpdates(ctx, caseId, { provider });
    expect(r).toMatchObject({ ok: true, data: { outcome: "changes_detected", errorCode: null } });

    const record = (await getLatestCourtRecord(ctx, caseId))!;
    expect(record.provider).toBe("portaljust_http_test");
    expect(record.hearings.length).toBeGreaterThan(0);
    expect(record).not.toHaveProperty("parties");

    for (const [client, org] of [
      [w.lawyerA1.client, w.orgA],
      [w.adminA.client, w.orgA],
    ] as const) {
      expect(await getLatestCourtRecord(await contextFor(client, org), caseId)).toBeNull();
    }

    // Simulated data is never added to a case that has real data; the record stays as it was.
    resetRateLimits();
    const mixed = await checkCaseForUpdates(ctx, caseId, { provider: mock() });
    expect(mixed).toMatchObject({ ok: true, data: { outcome: "failed", errorCode: "data_source_mismatch", eventsCreated: 0 } });
    expect(await snapshots(caseId)).toEqual(["portaljust_http_test"]);
    expect(await getLatestCourtRecord(ctx, caseId)).toEqual(record);
  });

  it("never fetches real data for a case that has simulated data, nor for an unlisted case", async () => {
    const simulated = w.caseA1;
    const ctx = await contextFor(w.lawyerA1.client, w.orgA);
    // Give the case a simulated baseline, then try the test mode on it.
    const first = await checkCaseForUpdates(ctx, simulated, { provider: mock() });
    expect(first.ok).toBe(true);
    const before = await snapshots(simulated);

    const { provider, fetchImpl } = testProvider();
    resetRateLimits();
    const mixed = await checkCaseForUpdates(ctx, simulated, { provider });
    expect(mixed).toMatchObject({ ok: true, data: { outcome: "failed", errorCode: "data_source_mismatch" } });

    const unlisted = await newCase(`${(Date.now() % 100000) + 1}/3/2025`);
    const refused = await checkCaseForUpdates(ctx, unlisted, { provider });
    expect(refused).toMatchObject({ ok: true, data: { outcome: "failed", errorCode: "case_not_on_test_list" } });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await snapshots(simulated)).toEqual(before);
    expect(await snapshots(unlisted)).toEqual([]);
  });

  it("the unsecured label is accepted only from the test provider", async () => {
    const caseId = await newCase(`${(Date.now() % 100000) + 2}/3/2025`);
    const impostor: CourtDataProvider = {
      id: "other_source",
      fetchCase: async () => ({
        kind: "ok",
        source: { provider: "other_source", sourceReference: null, fetchedAt: new Date().toISOString(), transport: "http_public_test" },
        payload: {},
      }),
    };
    const r = await checkCaseForUpdates(await contextFor(w.lawyerA1.client, w.orgA), caseId, { provider: impostor });
    expect(r).toMatchObject({ ok: true, data: { outcome: "failed", errorCode: "insecure_transport_refused" } });
    expect(await snapshots(caseId)).toEqual([]);
  });
});
