import Link from "next/link";
import { Bell, LogOut, Scale, TriangleAlert } from "lucide-react";
import { logoutAction } from "@/app/actions/auth";
import { switchOrganizationAction } from "@/app/actions/organization";
import { LanguageSwitcher } from "@/components/app/language-switcher";
import { RoleBadge } from "@/components/app/status-badges";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { serverEnv } from "@/lib/env";
import { requirePageContext } from "@/server/context";
import { getUnreadNotificationCount } from "@/server/dal/notifications";

// Every page below is private and per-user: always render on the server per request.
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const ctx = await requirePageContext();
  const { t } = ctx;
  const isAdmin = ctx.activeOrg?.role === "admin";
  const unread = await getUnreadNotificationCount(ctx);
  const portalTest = serverEnv().COURT_DATA_PROVIDER === "portaljust_http_test";

  return (
    <div className="flex min-h-screen flex-col">
      {portalTest && (
        <div
          role="note"
          data-testid="portal-test-banner"
          className="flex items-start justify-center gap-2 bg-amber-100 px-4 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t.portalTest.banner}</span>
        </div>
      )}
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/dashboard" className="flex items-center gap-2 font-semibold tracking-tight">
            <Scale className="size-5" aria-hidden />
            DosarIA
          </Link>
          {ctx.activeOrg && (
            <nav className="flex items-center gap-4 text-sm" aria-label={t.nav.mainLabel}>
              <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">
                {t.nav.dashboard}
              </Link>
              <Link href="/cases" className="text-muted-foreground hover:text-foreground">
                {t.nav.cases}
              </Link>
              <Link href="/settings" className="text-muted-foreground hover:text-foreground">
                {isAdmin ? t.nav.organization : t.nav.team}
              </Link>
              <Link
                href="/notifications"
                className="flex items-center gap-1 text-muted-foreground hover:text-foreground"
                data-testid="notifications-link"
              >
                <Bell className="size-4" aria-hidden />
                {t.nav.notifications}
                {unread > 0 && (
                  <span
                    className="rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground"
                    data-testid="unread-count"
                    aria-label={t.nav.unreadCount(unread)}
                  >
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </Link>
            </nav>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-3 text-sm">
            {ctx.memberships.length > 1 ? (
              <form action={switchOrganizationAction} className="flex items-center gap-2">
                <label htmlFor="org-switch" className="sr-only">
                  {t.nav.activeOrganization}
                </label>
                <NativeSelect id="org-switch" name="organizationId" defaultValue={ctx.activeOrg?.organizationId} size="sm">
                  {ctx.memberships.map((m) => (
                    <NativeSelectOption key={m.organizationId} value={m.organizationId}>
                      {m.organizationName}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button type="submit" variant="outline" size="sm">
                  {t.nav.switchOrganization}
                </Button>
              </form>
            ) : (
              ctx.activeOrg && <span className="text-muted-foreground">{ctx.activeOrg.organizationName}</span>
            )}
            {ctx.activeOrg && <RoleBadge role={ctx.activeOrg.role} />}
            <Link href="/profile" className="text-muted-foreground hover:text-foreground" data-testid="current-user">
              {ctx.user.email}
            </Link>
            <LanguageSwitcher />
            <form action={logoutAction}>
              <Button type="submit" variant="ghost" size="sm">
                <LogOut aria-hidden />
                {t.nav.logout}
              </Button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{children}</main>
      <footer className="border-t py-4 text-center text-xs text-muted-foreground">{portalTest ? t.portalTest.footer : t.footer.text}</footer>
    </div>
  );
}
