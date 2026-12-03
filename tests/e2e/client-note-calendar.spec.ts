import { expect, test } from "@playwright/test";
import { canonicalHash } from "../../src/server/monitoring/canonical";
import { adminClient } from "../helpers/world";
import { login, logout, world } from "./helpers";

/* Client note drafts and the private calendar link (Romanian default interface). */
test.describe.configure({ mode: "serial" });

test("a court update offers an editable client note with the court's exact wording", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const w = world();
  const now = new Date().toISOString();
  const data = { label: `e2e-note-${w.tag}`, hearings: [] };
  const { error } = await adminClient().rpc("record_monitoring_run", {
    p_case_id: w.caseA1,
    p_organization_id: w.orgA,
    p_triggered_by: null as unknown as string,
    p_trigger_type: "scheduled",
    p_provider: "mock",
    p_started_at: now,
    p_finished_at: now,
    p_outcome: "changes_detected",
    p_snapshot: { source_reference: "mock://e2e", fetched_at: now, completeness: "complete", content_hash: canonicalHash(data), data },
    p_events: [
      {
        event_type: "hearing_postponed",
        event_key: canonicalHash({ e2e: w.tag, note: true }),
        occurred_on: "2027-01-09",
        details: { previous_date: "2026-12-12", new_date: "2027-01-09", solution_text: "Amână cauza pentru lipsă de procedură" },
        summary_ro: "Judecata a fost amânată (sintetic, E2E).",
        summary_en: "The hearing was adjourned (synthetic, E2E).",
        summary_source: "deterministic_template",
        requires_review: false,
      },
    ],
  });
  expect(error).toBeNull();

  await login(page, w.users.lawyerA1);
  await page.goto(`/cases/${w.caseA1}`);
  const event = page.getByTestId("events").locator("li").filter({ hasText: "Judecata a fost amânată (sintetic, E2E)." });
  const note = event.getByTestId("client-note");
  await note.getByText("Notă pentru client (ciornă)").click();
  const ro = note.getByLabel("În română");
  await expect(ro).toHaveValue(/^Bună ziua,/);
  await expect(ro).toHaveValue(/„Amână cauza pentru lipsă de procedură”/);
  await expect(ro).toHaveValue(/Următorul termen de judecată este 09 ianuarie 2027\./);
  await expect(note.getByLabel("În engleză")).toHaveValue(/The next hearing is on 09 January 2027\./);

  await ro.fill("Bună ziua,\n\nText editat de avocat.");
  await note.getByRole("button", { name: "Copiați" }).first().click();
  await expect(note.getByRole("button", { name: "Copiat" })).toBeVisible();
  // Windows clipboards return CRLF line endings.
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.replace(/\r\n/g, "\n")).toBe("Bună ziua,\n\nText editat de avocat.");
  await logout(page);
});

test("a postponed ruling is named correctly, and the court record shows the short outcome", async ({ page }) => {
  const w = world();
  const now = new Date().toISOString();
  const hearing = (date: string, outcomeLabel: string | null, solutionText: string | null) => ({
    date,
    time: "14:00",
    panel: "C1",
    solutionType: solutionText ? "postponement" : null,
    outcomeLabel,
    solutionText,
  });
  const data = {
    courtCaseNumber: "x",
    courtName: "Tribunalul București",
    subject: null,
    stage: "Apel",
    status: "În curs",
    category: null,
    parties: [],
    lastModifiedAtSource: null,
    hearings: [
      hearing("2026-11-04", "Amână cauza", "Amână cauza"), // the same text must not appear twice
      hearing("2026-11-18", "Amână pronunţarea", "Text al instanței (sintetic)."),
      hearing("2099-12-02", null, null),
    ],
  };
  const { error } = await adminClient().rpc("record_monitoring_run", {
    p_case_id: w.caseA1,
    p_organization_id: w.orgA,
    p_triggered_by: null as unknown as string,
    p_trigger_type: "scheduled",
    p_provider: "mock",
    p_started_at: now,
    p_finished_at: now,
    p_outcome: "changes_detected",
    p_snapshot: { source_reference: "mock://e2e-outcome", fetched_at: now, completeness: "complete", content_hash: canonicalHash(data), data },
    p_events: [
      {
        event_type: "hearing_postponed",
        event_key: canonicalHash({ e2e: w.tag, rulingPostponed: true }),
        occurred_on: "2099-12-02",
        details: {
          previous_date: "2026-11-18",
          new_date: "2099-12-02",
          solution_text: "Text al instanței (sintetic).",
          postponed: "ruling",
        },
        summary_ro: "Pronunțarea a fost amânată (sintetic, E2E).",
        summary_en: "The ruling was postponed (synthetic, E2E).",
        summary_source: "deterministic_template",
        requires_review: false,
      },
    ],
  });
  expect(error).toBeNull();

  await login(page, w.users.lawyerA1);
  await page.goto(`/cases/${w.caseA1}`);
  const event = page.getByTestId("events").locator("li").filter({ hasText: "Pronunțarea a fost amânată (sintetic, E2E)." });
  await expect(event.getByText("Pronunțare amânată", { exact: true })).toBeVisible();
  await expect(event.getByText("Cauză amânată", { exact: true })).toHaveCount(0);
  await event.getByText("Notă pentru client (ciornă)").click();
  await expect(event.getByLabel("În română")).toHaveValue(/instanța a amânat pronunțarea\. Următoarea dată publicată este 02 decembrie 2099\./);

  // Newest first: no outcome, short outcome plus text, short outcome only.
  const hearings = page.getByTestId("court-record").getByTestId("court-hearing");
  await expect(hearings.nth(0)).toContainText("Nicio soluție publicată.");
  await expect(hearings.nth(1).getByTestId("court-outcome")).toHaveText("Amână pronunţarea");
  await expect(hearings.nth(1).getByTestId("court-outcome-text")).toHaveText("Text al instanței (sintetic).");
  await expect(hearings.nth(2).getByTestId("court-outcome")).toHaveText("Amână cauza");
  await expect(hearings.nth(2).getByTestId("court-outcome-text")).toHaveCount(0);

  await page.goto("/notifications");
  await expect(page.getByText("Pronunțare amânată: Pronunțarea a fost amânată (sintetic, E2E).").first()).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByText("Pronunțare amânată", { exact: true }).first()).toBeVisible();
  await logout(page);
});

test("the court record shows a date written in the court's text, as unconfirmed information", async ({ page }) => {
  const w = world();
  const now = new Date().toISOString();
  const data = {
    courtCaseNumber: "x",
    courtName: "Tribunalul București",
    subject: null,
    stage: "Apel",
    status: "În curs",
    category: null,
    parties: [],
    lastModifiedAtSource: null,
    hearings: [
      {
        date: "2099-11-18",
        time: "14:00",
        panel: "C1",
        solutionType: "postponement",
        outcomeLabel: "Amână pronunţarea",
        solutionText: "Amână pronunţarea la data de 02.12.2099 (sintetic).",
      },
    ],
  };
  const { error } = await adminClient().rpc("record_monitoring_run", {
    p_case_id: w.caseA2,
    p_organization_id: w.orgA,
    p_triggered_by: null as unknown as string,
    p_trigger_type: "scheduled",
    p_provider: "mock",
    p_started_at: now,
    p_finished_at: now,
    p_outcome: "no_changes",
    p_snapshot: { source_reference: "mock://e2e-text-date", fetched_at: now, completeness: "complete", content_hash: canonicalHash(data), data },
  });
  expect(error).toBeNull();

  await login(page, w.users.lawyerA2);
  await page.goto(`/cases/${w.caseA2}`);
  await expect(page.getByTestId("court-text-date")).toHaveText(
    "Dată menționată în textul instanței: 02 decembrie 2099. Nu apare încă în lista de ședințe, deci nu este confirmată; verificați pe portal.",
  );
  // Information only: the date appears nowhere else on the page (no reminder, no hearing).
  await expect(page.getByText("02 decembrie 2099")).toHaveCount(1);
  await logout(page);
});

test("the calendar link is shown once, serves a calendar, and stops working when turned off", async ({ page }) => {
  const w = world();
  await login(page, w.users.lawyerA2);
  await page.goto("/notifications");
  const card = page.getByTestId("calendar-card");
  await card.getByRole("button", { name: "Creați linkul de calendar" }).click();
  const url = await page.getByTestId("calendar-link").getByRole("textbox").inputValue();
  expect(url).toMatch(/\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/);

  // Calendar apps fetch it without signing in.
  const feed = await page.request.get(url, { headers: { cookie: "" } });
  expect(feed.status()).toBe(200);
  expect(feed.headers()["content-type"]).toBe("text/calendar; charset=utf-8");
  expect(await feed.text()).toContain("BEGIN:VCALENDAR");

  await page.reload();
  await expect(page.getByTestId("calendar-status")).toContainText("Activ din");
  await expect(page.getByTestId("calendar-link")).toHaveCount(0); // never shown again
  await card.getByRole("button", { name: "Dezactivați linkul" }).click();
  await expect(page.getByTestId("calendar-status")).toHaveCount(0);
  expect((await page.request.get(url)).status()).toBe(404);
  await logout(page);
});
