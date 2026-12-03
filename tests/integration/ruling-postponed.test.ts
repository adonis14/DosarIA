import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetRateLimits } from "@/lib/security/rate-limit";
import type { Json } from "@/lib/supabase/database.types";
import { getAuthorizedCaseEvents, getLatestCourtRecord } from "@/server/dal/events";
import { listNotifications } from "@/server/dal/notifications";
import { canonicalHash } from "@/server/monitoring/canonical";
import { checkCaseForUpdates } from "@/server/monitoring/check-case";
import { normalizeCourtCase } from "@/server/monitoring/normalize";
import type { CourtDataProvider } from "@/server/monitoring/types";
import { contextFor } from "../helpers/context";
import { adminClient, buildWorld, type World } from "../helpers/world";

/* Postponed rulings and short outcomes, against the local database. Synthetic data only. */

let w: World;
beforeAll(async () => {
  w = await buildWorld();
});
beforeEach(() => resetRateLimits());

type Hearing = { data: string; solutie?: string; solutieSumar?: string };
const payload = (number: string, sedinte: Hearing[]) => ({
  numar: number,
  institutie: "Tribunalul București",
  stadiuProcesual: "Apel",
  stareDosar: "În curs",
  parti: [],
  sedinte: sedinte.map((s) => ({ ora: "14:00", ...s })),
});
const provider = (data: unknown): CourtDataProvider => ({
  id: "mock",
  fetchCase: async () => ({
    kind: "ok",
    source: { provider: "mock", sourceReference: "mock://ruling-postponed", fetchedAt: new Date().toISOString(), transport: "mock" },
    payload: data,
  }),
});

async function newCase(number: string) {
  const { data, error } = await w.adminA.client
    .from("cases")
    .insert({
      organization_id: w.orgA,
      court_case_number: number,
      court_name: "Tribunalul București",
      title: "Dosar de test (sintetic)",
      matter_type: "administrative",
      assigned_user_id: w.lawyerA1.id,
      assigned_assistant_id: w.assistantA.id,
      created_by: w.adminA.id,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

describe("postponed rulings", () => {
  it("a record saved by the previous version: the next check adds short outcomes with no false update or alert", async () => {
    const number = `${(Date.now() % 100000) + 11}/3/2025`;
    const caseId = await newCase(number);
    const raw = payload(number, [
      { data: "2026-11-18", solutie: "Amână pronunţarea", solutieSumar: "Text sintetic." },
      { data: "2099-12-02" },
    ]);

    // Save the record the way the previous version did: without short outcomes.
    const normalized = normalizeCourtCase(raw);
    if (normalized.kind !== "complete") throw new Error(normalized.kind);
    const old = JSON.parse(JSON.stringify(normalized.data)) as { hearings: Record<string, unknown>[] };
    for (const h of old.hearings) delete h.outcomeLabel;
    const now = new Date().toISOString();
    const { error } = await adminClient().rpc("record_monitoring_run", {
      p_case_id: caseId,
      p_organization_id: w.orgA,
      p_triggered_by: null as unknown as string,
      p_trigger_type: "scheduled",
      p_provider: "mock",
      p_started_at: now,
      p_finished_at: now,
      p_outcome: "no_changes",
      p_snapshot: {
        source_reference: "mock://previous-version",
        fetched_at: now,
        completeness: "complete",
        content_hash: canonicalHash(old),
        data: old,
      } as unknown as Json,
    });
    expect(error).toBeNull();

    const ctx = await contextFor(w.lawyerA1.client, w.orgA);
    expect((await getLatestCourtRecord(ctx, caseId))!.hearings[0]).toMatchObject({ outcomeLabel: null, solutionText: "Text sintetic." });

    const r = await checkCaseForUpdates(ctx, caseId, { provider: provider(raw) });
    expect(r).toMatchObject({ ok: true, data: { outcome: "no_changes", eventsCreated: 0 } });
    expect(await getAuthorizedCaseEvents(ctx, caseId)).toEqual([]);
    const { data: alerts } = await adminClient().from("notifications").select("id").eq("case_id", caseId).eq("kind", "court_update");
    expect(alerts).toEqual([]);
    expect((await getLatestCourtRecord(ctx, caseId))!.hearings[0]).toMatchObject({
      outcomeLabel: "Amână pronunţarea",
      solutionText: "Text sintetic.",
    });
  });

  it("a new one is saved and alerted with the right details, marks the old date for review and opens no ruling task", async () => {
    const number = `${(Date.now() % 100000) + 12}/3/2025`;
    const caseId = await newCase(number);
    const lawyer = await contextFor(w.lawyerA1.client, w.orgA);

    await checkCaseForUpdates(lawyer, caseId, { provider: provider(payload(number, [{ data: "2099-12-02" }])) });
    resetRateLimits();
    const r = await checkCaseForUpdates(lawyer, caseId, {
      provider: provider(
        payload(number, [
          { data: "2099-12-02", solutie: "Amână pronunţarea", solutieSumar: "Text sintetic." },
          { data: "2099-12-16" },
        ]),
      ),
    });
    expect(r).toMatchObject({ ok: true, data: { outcome: "changes_detected", eventsCreated: 1 } });

    const event = (await getAuthorizedCaseEvents(lawyer, caseId)).find((e) => e.event_type === "hearing_postponed")!;
    expect(event.details.postponed).toBe("ruling");
    expect(event.summary_ro).toContain("instanța a amânat pronunțarea");
    expect(event.summary_ro).not.toContain("a amânat cauza");

    const { data: reminders } = await adminClient()
      .from("deadline_reminders")
      .select("due_date, status")
      .eq("case_id", caseId)
      .order("due_date");
    expect(reminders).toEqual([
      { due_date: "2099-12-02", status: "needs_review" },
      { due_date: "2099-12-16", status: "proposed" },
    ]);
    const { data: tasks } = await adminClient().from("ruling_followups").select("id").eq("case_id", caseId);
    expect(tasks).toEqual([]);

    // The alert list gets the details it needs for the right label; unrelated colleagues get nothing.
    const alertFor = async (client: World["adminA"]["client"]) =>
      (await listNotifications(await contextFor(client, w.orgA))).find((n) => n.case_id === caseId && n.kind === "court_update" && n.case_events?.event_type === "hearing_postponed");
    expect((await alertFor(w.assistantA.client))?.case_events?.details?.postponed).toBe("ruling");
    expect(await alertFor(w.lawyerA2.client)).toBeUndefined();
  });
});
