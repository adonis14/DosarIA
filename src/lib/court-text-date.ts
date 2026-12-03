/**
 * The next date written in a court's postponement text, e.g. "Amână pronunţarea
 * la data de 17.12.2026". The portal usually lists that date as a hearing only
 * later, so the app shows it as information. It is never a deadline, a
 * reminder or a confirmed hearing.
 *
 * Deliberately strict. A date counts only if it:
 *   - follows "la" or "pentru" (optionally "data de" / "termenul din|de"),
 *   - is a real calendar date,
 *   - is after the hearing and at most 366 days after it.
 * If the text contains more than one such date, nothing is returned.
 */
const PATTERN = /(?:^|[^\p{L}])(?:la|pentru)\s+(?:data\s+de\s+|termenul\s+(?:din\s+|de\s+)?)?(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?!\d)/giu;
const MAX_DAYS_AHEAD = 366;

function isoIfValid(day: string, month: string, year: string): string | null {
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/** YYYY-MM-DD, or null when the text does not give exactly one usable next date. */
export function nextDateInCourtText(text: string | null | undefined, hearingDate: string): string | null {
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(hearingDate)) return null;
  const latest = new Date(Date.parse(`${hearingDate}T00:00:00Z`) + MAX_DAYS_AHEAD * 86_400_000).toISOString().slice(0, 10);
  const found = new Set<string>();
  for (const m of text.matchAll(PATTERN)) {
    const iso = isoIfValid(m[1], m[2], m[3]);
    if (iso && iso > hearingDate && iso <= latest) found.add(iso);
  }
  return found.size === 1 ? [...found][0] : null;
}
