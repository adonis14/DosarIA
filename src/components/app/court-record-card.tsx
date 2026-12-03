import { CourtText } from "@/components/app/court-text";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Dictionary, Locale } from "@/i18n";
import { formatDate, formatDateTime } from "@/lib/format";
import type { CourtRecord, CourtRecordHearing } from "@/lib/shared-types";

const RECENT = 5;

function Hearing({ h, t, locale }: { h: CourtRecordHearing; t: Dictionary; locale: Locale }) {
  return (
    <li className="grid gap-1 py-3" data-testid="court-hearing">
      <p className="flex flex-wrap gap-x-2 text-sm font-medium">
        <span>
          {formatDate(h.date, locale)}
          {h.time ? `, ${h.time}` : ""}
        </span>
        {h.panel && (
          <span className="font-normal text-muted-foreground">
            {t.courtRecord.panel}: <span lang="ro">{h.panel}</span>
          </span>
        )}
      </p>
      {h.outcomeLabel && (
        <p className="text-sm font-medium" data-testid="court-outcome">
          <CourtText value={h.outcomeLabel} />
        </p>
      )}
      {h.solutionText && h.solutionText !== h.outcomeLabel && (
        <p className="text-sm break-words whitespace-pre-wrap" lang="ro" data-testid="court-outcome-text">
          {h.solutionText}
        </p>
      )}
      {!h.outcomeLabel && !h.solutionText && <p className="text-sm text-muted-foreground">{t.courtRecord.noOutcome}</p>}
    </li>
  );
}

/** The last complete court record, exactly as stored (newest hearing first). Read-only. */
export function CourtRecordCard({
  record,
  sourceLabel,
  t,
  locale,
}: {
  record: CourtRecord;
  sourceLabel: string;
  t: Dictionary;
  locale: Locale;
}) {
  const hearings = [...record.hearings].reverse();
  const recent = hearings.slice(0, RECENT);
  const older = hearings.slice(RECENT);
  return (
    <Card data-testid="court-record">
      <CardHeader>
        <CardTitle>{t.courtRecord.title}</CardTitle>
        <CardDescription>
          {sourceLabel} {t.courtRecord.savedOn.replace("{date}", formatDateTime(record.fetchedAt, locale))}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">{t.courtRecord.subject}</dt>
            <dd className="mt-1 font-medium">
              <CourtText value={record.subject} />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t.courtRecord.stage}</dt>
            <dd className="mt-1 font-medium">
              <CourtText value={record.stage} />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t.courtRecord.category}</dt>
            <dd className="mt-1 font-medium">
              <CourtText value={record.category} />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t.courtRecord.sourceUpdated}</dt>
            <dd className="mt-1 font-medium">{formatDateTime(record.lastModifiedAtSource, locale)}</dd>
          </div>
        </dl>
        <div>
          <h3 className="text-sm font-medium" data-testid="court-hearing-count">
            {t.courtRecord.hearings.replace("{count}", String(hearings.length))}
          </h3>
          {record.textDate && (
            <p
              className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
              data-testid="court-text-date"
            >
              {t.courtRecord.textDate.replace("{date}", formatDate(record.textDate, locale))}
            </p>
          )}
          {hearings.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{t.courtRecord.noHearings}</p>
          ) : (
            <ol className="divide-y">
              {recent.map((h, i) => (
                <Hearing key={i} h={h} t={t} locale={locale} />
              ))}
            </ol>
          )}
          {older.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-sm text-muted-foreground">
                {t.courtRecord.showOlder.replace("{count}", String(older.length))}
              </summary>
              <ol className="divide-y">
                {older.map((h, i) => (
                  <Hearing key={i} h={h} t={t} locale={locale} />
                ))}
              </ol>
            </details>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
