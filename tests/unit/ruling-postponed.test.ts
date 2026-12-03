import { describe, expect, it } from "vitest";
import { en } from "@/i18n/dictionaries/en";
import { ro } from "@/i18n/dictionaries/ro";
import { buildClientNote } from "@/lib/client-note";
import { eventLabelKey } from "@/lib/event-label";
import { detectChanges } from "@/server/monitoring/diff";
import { classifySolution, isRulingPostponed, normalizeCourtCase, type NormalizedCase } from "@/server/monitoring/normalize";
import { summarizeDeterministically } from "@/server/summaries/deterministic";

/* "Amână pronunțarea" (ruling postponed) is not "Amână cauza" (case postponed). Synthetic data only. */

type Hearing = { data: string; solutie?: string | null; solutieSumar?: string | null };

function caseWith(sedinte: Hearing[]): NormalizedCase {
  const r = normalizeCourtCase({
    numar: "1234/2/2026",
    institutie: "Curtea de Apel București",
    stadiuProcesual: "Apel",
    stareDosar: "În curs",
    parti: [],
    sedinte: sedinte.map((s) => ({ ora: "14:00", ...s })),
  });
  if (r.kind !== "complete") throw new Error(r.kind);
  return r.data;
}

const changes = (before: Hearing[], after: Hearing[]) =>
  detectChanges(caseWith(before), caseWith(after), { previousHash: "synthetic", today: "2026-12-03" });

describe("telling the two apart", () => {
  it.each([
    "Amână pronunţarea", // portal spelling (cedilla)
    "Amână pronunțarea", // standard spelling (comma below)
    "AMÂNĂ PRONUNŢAREA",
    "Amana pronuntarea",
    "Amânare pronunțare",
    "Amânarea pronunțării",
    "  Amână   pronunţarea ",
  ])("ruling postponed: %s", (label) => {
    expect(isRulingPostponed(label, null)).toBe(true);
    expect(classifySolution(label)).toBe("postponement"); // the type itself is unchanged
  });

  it.each(["Amână cauza", "Amână judecarea cauzei", "Amână judecata", "Amânat", "Admite cererea", "Încheiere", "Termen preschimbat", "", null])(
    "not a postponed ruling: %s",
    (label) => expect(isRulingPostponed(label, null)).toBe(false),
  );

  it("the short outcome decides; the longer text is used only when the short one does not say", () => {
    expect(isRulingPostponed("Amână", "Amână pronunţarea la data de 16.12.2026.")).toBe(true);
    expect(isRulingPostponed(null, "Amână pronunţarea.")).toBe(true);
    expect(isRulingPostponed("Amână", "Amână cauza pentru lipsă de procedură.")).toBe(false);
    expect(isRulingPostponed("Amână cauza", "Amână pronunţarea.")).toBe(false);
    // Mentioned later in the text: not what this hearing decided.
    expect(isRulingPostponed("Amână", "Respinge cererea de a amâna pronunţarea.")).toBe(false);
  });
});

describe("short outcome", () => {
  it("is kept exactly as published, next to the longer text", () => {
    const c = caseWith([
      { data: "2026-11-18", solutie: "Amână pronunţarea", solutieSumar: "Text sintetic." },
      { data: "2026-12-02", solutie: "Amână cauza" },
      { data: "2026-12-16" },
    ]);
    expect(c.hearings.map((h) => [h.outcomeLabel, h.solutionText])).toEqual([
      ["Amână pronunţarea", "Text sintetic."],
      ["Amână cauza", "Amână cauza"],
      [null, null],
    ]);
  });
});

describe("updates", () => {
  const pending: Hearing[] = [{ data: "2026-12-02" }];

  it("a postponed ruling says so everywhere, and does not say what the next date is for", () => {
    const [event, ...others] = changes(pending, [
      { data: "2026-12-02", solutie: "Amână pronunţarea", solutieSumar: "Text sintetic." },
      { data: "2026-12-16" },
    ]);
    expect(others).toEqual([]);
    // Same stored type: the database uses it to mark the old date's reminder for review.
    expect(event).toMatchObject({
      type: "hearing_postponed",
      requiresReview: false,
      suggestedReminderDate: "2026-12-16",
      details: { previous_date: "2026-12-02", new_date: "2026-12-16", solution_text: "Text sintetic.", postponed: "ruling" },
    });

    const s = summarizeDeterministically(event);
    expect(s.ro).toBe(
      "La termenul din 2 decembrie 2026 instanța a amânat pronunțarea („Text sintetic.”). Următoarea dată afișată este 16 decembrie 2026.",
    );
    expect(s.en).toBe(
      'At the hearing of 2 December 2026 the court postponed its ruling ("Text sintetic."). The next date shown is 16 December 2026.',
    );

    expect(ro.labels.eventType[eventLabelKey(event.type, event.details) as "ruling_postponed"]).toBe("Pronunțare amânată");
    expect(en.labels.eventType[eventLabelKey(event.type, event.details) as "ruling_postponed"]).toBe("Ruling postponed");

    const note = (lang: "ro" | "en") =>
      buildClientNote(
        { eventType: event.type, details: event.details, occurredOn: event.occurredOn, caseNumber: "1234/2/2026", courtName: "Curtea", signer: null },
        lang,
      )!;
    expect(note("ro")).toContain("instanța a amânat pronunțarea. Următoarea dată publicată este 16 decembrie 2026.");
    expect(note("ro")).not.toMatch(/judecarea cauzei|termen de judecată/);
    expect(note("ro")).toContain("„Text sintetic.”");
    expect(note("en")).toContain("the court postponed its ruling. The next published date is 16 December 2026.");
    expect(note("en")).not.toMatch(/adjourned|next hearing/);
  });

  it("without a new date, it still needs review and says no date is shown", () => {
    const [event] = changes(pending, [{ data: "2026-12-02", solutie: "Amână pronunţarea" }]);
    expect(event).toMatchObject({ type: "hearing_postponed", requiresReview: true, details: { postponed: "ruling", new_date: null } });
    expect(summarizeDeterministically(event).ro).toContain(
      "a amânat pronunțarea („Amână pronunţarea”). Nu este afișată încă o dată nouă în lista de ședințe.",
    );
    expect(event.details.text_date).toBeNull(); // the short outcome alone gives no date
  });

  it("a postponed case keeps its wording and label", () => {
    const [event] = changes(pending, [{ data: "2026-12-02", solutie: "Amână cauza" }, { data: "2026-12-16" }]);
    expect(event.details).not.toHaveProperty("postponed");
    expect(summarizeDeterministically(event).ro).toContain("instanța a amânat cauza");
    expect(eventLabelKey(event.type, event.details)).toBe("hearing_postponed");
  });

  it("outcomes waiting for the lawyer's decision behave as before", () => {
    for (const solutie of ["Încheiere", "Termen preschimbat", "Alte soluţii"]) {
      const [event] = changes(pending, [{ data: "2026-12-02", solutie }]);
      expect(event, solutie).toMatchObject({ type: "decision_issued", requiresReview: true });
    }
  });

  it("updates saved before this change, and other types, keep their labels", () => {
    expect(eventLabelKey("hearing_postponed", { previous_date: "2026-12-02" })).toBe("hearing_postponed");
    expect(eventLabelKey("hearing_postponed", null)).toBe("hearing_postponed");
    expect(eventLabelKey("decision_issued", { postponed: "ruling" })).toBe("decision_issued");
  });

  it("a record saved without short outcomes does not cause a false update", () => {
    const now = caseWith([
      { data: "2026-11-18", solutie: "Amână pronunţarea", solutieSumar: "Text sintetic." },
      { data: "2026-12-02" },
    ]);
    const saved: NormalizedCase = {
      ...now,
      hearings: now.hearings.map((h) => {
        const old = { ...h };
        delete old.outcomeLabel;
        return old;
      }),
    };
    expect(detectChanges(saved, now, { previousHash: "synthetic", today: "2026-12-01" })).toEqual([]);
  });
});
