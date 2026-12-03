import { describe, expect, it } from "vitest";
import { nextDateInCourtText } from "@/lib/court-text-date";
import { buildClientNote } from "@/lib/client-note";
import { detectChanges } from "@/server/monitoring/diff";
import { normalizeCourtCase, type NormalizedCase } from "@/server/monitoring/normalize";
import { summarizeDeterministically } from "@/server/summaries/deterministic";

/* The next date written in a court's postponement text. Synthetic texts with the portal's real wording patterns. */

describe("reading the date", () => {
  const h = "2026-12-02";

  it.each([
    ["Amână pronunţarea la data de 17.12.2026. Pronunţată azi, 02.12.2026.", "2026-12-17"],
    ["Amână pronunţarea la 4.12.2026.", "2026-12-04"],
    ["Amână pronunțarea pentru data de 17/12/2026.", "2026-12-17"],
    ["Amână cauza la termenul din 17-12-2026 pentru lipsă de procedură.", "2026-12-17"],
    ["Acordă termen la termenul de 08.01.2027.", "2027-01-08"],
    ["AMÂNĂ PRONUNŢAREA LA DATA DE 17.12.2026", "2026-12-17"],
    ["Amână pronunţarea la data de 17.12.2026, la data de 17.12.2026.", "2026-12-17"], // repeated, same date
  ])("%s -> %s", (text, expected) => expect(nextDateInCourtText(text, h)).toBe(expected));

  it.each([
    ["no 'la' or 'pentru' before the date", "Amână pronunţarea. Pronunţată azi, 17.12.2026."],
    ["the hearing date itself", "Amână pronunţarea la data de 02.12.2026."],
    ["a date before the hearing", "Amână pronunţarea la data de 01.12.2026."],
    ["more than 366 days later", "Amână pronunţarea la data de 04.12.2027."],
    ["not a real date", "Amână pronunţarea la data de 31.02.2027."],
    ["two different dates", "Amână pronunţarea la data de 17.12.2026 sau pentru data de 18.12.2026."],
    ["part of another number", "Amână pronunţarea la 117.12.2026."],
    ["inside a word ('pentrula')", "Vezi dosarulla 17.12.2026."],
    ["no text", ""],
  ])("nothing when: %s", (_why, text) => expect(nextDateInCourtText(text, h)).toBeNull());

  it("accepts up to exactly 366 days after the hearing", () => {
    expect(nextDateInCourtText("Amână pronunţarea la data de 03.12.2027.", h)).toBe("2027-12-03");
  });

  it("needs a valid hearing date", () => {
    expect(nextDateInCourtText("Amână pronunţarea la data de 17.12.2026.", "02.12.2026")).toBeNull();
  });
});

describe("in updates", () => {
  type Hearing = { data: string; solutie?: string; solutieSumar?: string };
  const caseWith = (sedinte: Hearing[]): NormalizedCase => {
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
  };
  const text = "Amână pronunţarea la data de 17.12.2026. Pronunţată azi, 02.12.2026.";

  it("a postponement with no hearing listed yet mentions the date, but proposes no reminder", () => {
    const [event] = detectChanges(caseWith([{ data: "2026-12-02" }]), caseWith([{ data: "2026-12-02", solutie: "Amână pronunţarea", solutieSumar: text }]), {
      previousHash: "synthetic",
      today: "2026-12-03",
    });
    expect(event).toMatchObject({
      type: "hearing_postponed",
      requiresReview: true,
      suggestedReminderDate: null,
      details: { new_date: null, text_date: "2026-12-17", postponed: "ruling" },
    });
    const s = summarizeDeterministically(event);
    expect(s.ro).toContain("Nu este afișată încă o dată nouă în lista de ședințe. Textul instanței menționează data de 17 decembrie 2026.");
    expect(s.en).toContain("No new date is listed yet. The court's text mentions 17 December 2026.");

    // The client note quotes the court's wording and does not state the date as a fact.
    const note = buildClientNote(
      { eventType: event.type, details: event.details, occurredOn: event.occurredOn, caseNumber: "1234/2/2026", courtName: "Curtea", signer: null },
      "ro",
    )!;
    expect(note).toContain("Nu a fost publicată încă o dată nouă");
    expect(note).toContain(`„${text}”`);
  });

  it("when the next hearing is listed, that date is used and the text is not read", () => {
    const [event] = detectChanges(
      caseWith([{ data: "2026-12-02" }]),
      caseWith([{ data: "2026-12-02", solutie: "Amână pronunţarea", solutieSumar: text }, { data: "2026-12-16" }]),
      { previousHash: "synthetic", today: "2026-12-03" },
    );
    expect(event.details.new_date).toBe("2026-12-16");
    expect(event.details).not.toHaveProperty("text_date");
    expect(summarizeDeterministically(event).ro).not.toContain("Textul instanței menționează");
  });

  it("a postponed case gets the same information", () => {
    const [event] = detectChanges(
      caseWith([{ data: "2026-12-02" }]),
      caseWith([{ data: "2026-12-02", solutie: "Amână cauza", solutieSumar: "Amână cauza la data de 08.01.2027." }]),
      { previousHash: "synthetic", today: "2026-12-03" },
    );
    expect(event.details.text_date).toBe("2027-01-08");
    expect(summarizeDeterministically(event).ro).toContain("Noul termen nu este încă afișat. Textul instanței menționează data de 8 ianuarie 2027.");
  });
});
