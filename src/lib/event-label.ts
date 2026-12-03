/**
 * Which label to show for a court update (a key of `labels.eventType`).
 *
 * "Amână cauza" (case postponed) and "Amână pronunțarea" (ruling postponed)
 * are both stored as `hearing_postponed`: for both, the database marks the old
 * date's reminder for review. They mean different things to a lawyer, so
 * `details.postponed` says which one it was. Updates saved before this was
 * added do not have it and keep the general label.
 */
export function eventLabelKey(eventType: string, details: Record<string, string | null | undefined> | null | undefined): string {
  return eventType === "hearing_postponed" && details?.postponed === "ruling" ? "ruling_postponed" : eventType;
}
