import "server-only";
import { z } from "zod";
import { logServerError } from "@/lib/errors";
import { nextDateInCourtText } from "@/lib/court-text-date";
import type { CourtRecord } from "@/lib/shared-types";
import { uuid } from "@/lib/validation";
import type { AuthContext } from "@/server/context";

export type CaseEventRow = {
  id: string;
  case_id: string;
  event_type:
    | "monitoring_started"
    | "hearing_scheduled"
    | "hearing_rescheduled"
    | "hearing_postponed"
    | "decision_issued"
    | "status_changed"
    | "stage_changed";
  occurred_on: string | null;
  /** Minimal facts (dates, the court's published wording); see diff.ts. */
  details: Record<string, string | null>;
  summary_ro: string;
  summary_en: string | null;
  summary_source: string;
  requires_review: boolean;
  detected_at: string;
};

export type MonitoringRunRow = {
  id: string;
  outcome: "changes_detected" | "no_changes" | "failed" | "incomplete" | "source_unavailable" | "never_checked";
  events_created: number;
  error_code: string | null;
  provider: string;
  started_at: string;
  finished_at: string;
};

const EVENT_COLUMNS =
  "id, case_id, event_type, occurred_on, details, summary_ro, summary_en, summary_source, requires_review, detected_at";

/** Events of one case; RLS returns nothing unless the caller may read the parent case. */
export async function getAuthorizedCaseEvents(ctx: AuthContext, caseId: string, limit = 100): Promise<CaseEventRow[]> {
  const id = uuid.safeParse(caseId);
  if (!id.success) return [];
  const { data, error } = await ctx.supabase
    .from("case_events")
    .select(EVENT_COLUMNS)
    .eq("case_id", id.data)
    .order("detected_at", { ascending: false })
    .limit(limit);
  if (error) {
    logServerError("getAuthorizedCaseEvents", error);
    throw new Error("Could not load events");
  }
  return (data ?? []) as CaseEventRow[];
}

export type RecentEventRow = CaseEventRow & { cases: { court_case_number: string; title: string } | null };

export async function getRecentEvents(ctx: AuthContext, limit = 10): Promise<RecentEventRow[]> {
  if (!ctx.activeOrg) return [];
  const { data, error } = await ctx.supabase
    .from("case_events")
    .select(`${EVENT_COLUMNS}, cases ( court_case_number, title )`)
    .eq("organization_id", ctx.activeOrg.organizationId)
    .neq("event_type", "monitoring_started")
    .order("detected_at", { ascending: false })
    .limit(limit);
  if (error) {
    logServerError("getRecentEvents", error);
    return [];
  }
  return (data ?? []) as RecentEventRow[];
}

/** Only the fields shown on the case page; party names are never read into the view. */
const StoredRecordSchema = z.object({
  subject: z.string().nullish().transform((v) => v ?? null),
  stage: z.string(),
  category: z.string().nullish().transform((v) => v ?? null),
  lastModifiedAtSource: z.string().nullish().transform((v) => v ?? null),
  hearings: z.array(
    z.object({
      date: z.string(),
      time: z.string().nullish().transform((v) => v ?? null),
      panel: z.string().nullish().transform((v) => v ?? null),
      outcomeLabel: z.string().nullish().transform((v) => v ?? null),
      solutionType: z.string().nullish().transform((v) => v ?? null),
      solutionText: z.string().nullish().transform((v) => v ?? null),
    }),
  ),
});

/** See CourtRecord.textDate: only after a postponement that is the latest hearing listed. */
function unlistedTextDate(hearings: { date: string; solutionType: string | null; solutionText: string | null }[]): string | null {
  const latest = hearings.reduce<(typeof hearings)[number] | null>((a, h) => (!a || h.date >= a.date ? h : a), null);
  return latest?.solutionType === "postponement" ? nextDateInCourtText(latest.solutionText, latest.date) : null;
}

/** The last complete court record (RLS: readable cases only), or null if there is none. */
export async function getLatestCourtRecord(ctx: AuthContext, caseId: string): Promise<CourtRecord | null> {
  const id = uuid.safeParse(caseId);
  if (!id.success) return null;
  const { data, error } = await ctx.supabase
    .from("case_snapshots")
    .select("provider, fetched_at, data")
    .eq("case_id", id.data)
    .eq("completeness", "complete")
    // Same order as the comparison baseline in check-case.ts.
    .order("created_at", { ascending: false })
    .order("fetched_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    logServerError("getLatestCourtRecord", error);
    return null;
  }
  const parsed = StoredRecordSchema.safeParse(data?.data);
  if (!data || !parsed.success) return null;
  const { hearings, ...rest } = parsed.data;
  return {
    provider: data.provider,
    fetchedAt: data.fetched_at,
    ...rest,
    hearings: hearings.map((h) => ({ date: h.date, time: h.time, panel: h.panel, outcomeLabel: h.outcomeLabel, solutionText: h.solutionText })),
    textDate: unlistedTextDate(hearings),
  };
}

export type CheckScheduleRow = { next_check_at: string; reason: string };

/** When the case is next checked automatically (RLS: readable cases only). */
export async function getCaseCheckSchedule(ctx: AuthContext, caseId: string): Promise<CheckScheduleRow | null> {
  const id = uuid.safeParse(caseId);
  if (!id.success) return null;
  const { data, error } = await ctx.supabase
    .from("case_check_schedule")
    .select("next_check_at, reason")
    .eq("case_id", id.data)
    .maybeSingle();
  if (error) {
    logServerError("getCaseCheckSchedule", error);
    return null;
  }
  return data;
}

export async function getCaseMonitoringRuns(ctx: AuthContext, caseId: string, limit = 10): Promise<MonitoringRunRow[]> {
  const id = uuid.safeParse(caseId);
  if (!id.success) return [];
  const { data, error } = await ctx.supabase
    .from("monitoring_runs")
    .select("id, outcome, events_created, error_code, provider, started_at, finished_at")
    .eq("case_id", id.data)
    .order("started_at", { ascending: false })
    .limit(limit);
  if (error) {
    logServerError("getCaseMonitoringRuns", error);
    return [];
  }
  return (data ?? []) as MonitoringRunRow[];
}
