import { beforeAll, describe, expect, it } from "vitest";
import type { Json } from "@/lib/supabase/database.types";
import { getLatestCourtRecord } from "@/server/dal/events";
import { canonicalHash } from "@/server/monitoring/canonical";
import { contextFor } from "../helpers/context";
import { adminClient, buildWorld, type World } from "../helpers/world";

/* The court record shows the date written in the latest postponement text. Synthetic data only. */

let w: World;
beforeAll(async () => {
  w = await buildWorld();
});

type H = { date: string; solutionType: string | null; outcomeLabel?: string | null; solutionText: string | null };

async function caseWithRecord(hearings: H[]) {
  const { data, error } = await w.adminA.client
    .from("cases")
    .insert({
      organization_id: w.orgA,
      court_case_number: `${(Date.now() % 100000) + Math.floor(Math.random() * 1000)}/3/2024`,
      court_name: "Tribunalul București",
      title: "Dosar de test (sintetic)",
      matter_type: "administrative",
      assigned_user_id: w.lawyerA1.id,
      created_by: w.adminA.id,
    })
    .select("id")
    .single();
  if (error) throw error;
  const record = {
    courtCaseNumber: "x",
    courtName: "Tribunalul București",
    subject: null,
    stage: "Apel",
    status: "În curs",
    category: null,
    parties: [],
    lastModifiedAtSource: null,
    hearings: hearings.map((h) => ({ time: "14:00", panel: "C1", documentReference: null, documentType: null, documentDate: null, ...h })),
  };
  const now = new Date().toISOString();
  const { error: runError } = await adminClient().rpc("record_monitoring_run", {
    p_case_id: data.id,
    p_organization_id: w.orgA,
    p_triggered_by: null as unknown as string,
    p_trigger_type: "scheduled",
    p_provider: "mock",
    p_started_at: now,
    p_finished_at: now,
    p_outcome: "no_changes",
    p_snapshot: { source_reference: "mock://text-date", fetched_at: now, completeness: "complete", content_hash: canonicalHash(record), data: record } as unknown as Json,
  });
  if (runError) throw runError;
  return data.id;
}

const TEXT = "Amână pronunţarea la data de 17.12.2026. Pronunţată azi, 02.12.2026.";

describe("date in the court's text", () => {
  it("is shown when the latest hearing is a postponement with no later hearing, including records saved before short outcomes", async () => {
    const id = await caseWithRecord([
      { date: "2026-11-18", solutionType: "postponement", solutionText: "Amână pronunţarea la data de 02.12.2026." },
      { date: "2026-12-02", solutionType: "postponement", solutionText: TEXT }, // no outcomeLabel: saved by an older version
    ]);
    const record = (await getLatestCourtRecord(await contextFor(w.lawyerA1.client, w.orgA), id))!;
    expect(record.textDate).toBe("2026-12-17");
    expect(record.hearings[1]).not.toHaveProperty("solutionType");
  });

  it("is not shown once the next hearing is listed, after a ruling or result waiting for the lawyer, or to people who cannot read the case", async () => {
    const listed = await caseWithRecord([
      { date: "2026-12-02", solutionType: "postponement", solutionText: TEXT },
      { date: "2026-12-17", solutionType: null, solutionText: null },
    ]);
    const ruling = await caseWithRecord([{ date: "2026-12-02", solutionType: "decision", solutionText: "Admite cererea. Fixează termen la data de 17.12.2026." }]);
    const other = await caseWithRecord([{ date: "2026-12-02", solutionType: "other", outcomeLabel: "Încheiere", solutionText: "Încheiere. Termen la data de 17.12.2026." }]);
    const lawyer = await contextFor(w.lawyerA1.client, w.orgA);
    for (const id of [listed, ruling, other]) expect((await getLatestCourtRecord(lawyer, id))!.textDate).toBeNull();

    const hidden = await caseWithRecord([{ date: "2026-12-02", solutionType: "postponement", solutionText: TEXT }]);
    expect(await getLatestCourtRecord(await contextFor(w.lawyerA2.client, w.orgA), hidden)).toBeNull();
    expect(await getLatestCourtRecord(await contextFor(w.lawyerB1.client, w.orgB), hidden)).toBeNull();
  });
});
