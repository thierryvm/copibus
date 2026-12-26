import { Suspense, lazy, useEffect, useState } from "react";
import { Discover } from "./Discover.tsx";
import { FreeCourse } from "./FreeCourse.tsx";
import { GoTo } from "./GoTo.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { Lines } from "./Lines.tsx";
import { Mascot } from "./Mascot.tsx";
import { Me } from "./Me.tsx";
import { NewDevice } from "./NewDevice.tsx";
import { Today } from "./Today.tsx";
import { UpdatePrompt } from "./UpdatePrompt.tsx";
import { Welcome } from "./Welcome.tsx";
import { needsWelcome, signedIn, welcomeDone } from "./welcomeState.ts";
import { Week } from "./Week.tsx";
import { useOnline } from "./useOnline.ts";
import { isAuthReturn } from "./authClient.ts";
import { importPlanningFromUrl, todayForImport } from "./planning.ts";
import { useBackupSync } from "./backup.ts";
import { useBackupCare } from "./useBackupCare.ts";
import { useVaultCare } from "./useVaultCare.ts";
import { useUpdateReady } from "./updateNotice.ts";

type Tab = "today" | "week" | "scan" | "me" | "lines" | "discover" | "course" | "gps" | "account" | "vault" | "privacy";

const Scanner = lazy(() => import("./Scanner.tsx"));
// Reached from Moi; loaded on demand so the day screens never wait on the account library.
const Account = lazy(() => import("./Account.tsx"));
const Vault = lazy(() => import("./Vault.tsx"));
const Privacy = lazy(() => import("./Privacy.tsx"));

const TABS: readonly { id: Tab; label: string; icon: string }[] = [
  { id: "today", label: "Aujourd'hui", icon: "M4 6h16M4 12h16M4 18h10" },
  { id: "week", label: "Semaine", icon: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm-2 5h18M8 3v4M16 3v4" },
  { id: "scan", label: "Scanner", icon: "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7 12h10" },
  { id: "me", label: "Moi", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0" },
];

const TAB_KEY = "copibus.tab";

/** Reached from the service sheet, the day screen and Moi, not from the tab bar. */
const HIDDEN_TABS: readonly Tab[] = ["lines", "discover", "course", "gps", "account", "vault", "privacy"];

/** Screens under Moi: the Moi tab stays lit while they are open. */
const UNDER_ME: readonly Tab[] = ["account", "vault", "privacy"];

function isTab(id: string | null): id is Tab {
  return TABS.some((t) => t.id === id) || HIDDEN_TABS.some((t) => t === id);
}

function readStoredTab(): Tab | null {
  try {
    const id = window.localStorage.getItem(TAB_KEY);
    return isTab(id) ? id : null;
  } catch {
    // Storage can be unavailable (private mode): fall back to the default tab.
    return null;
  }
}

function storeTab(tab: Tab): void {
  try {
    window.localStorage.setItem(TAB_KEY, tab);
  } catch {
    // Not critical: the tab simply will not be restored next time.
  }
}

/** Tab from the URL hash, else the last tab used, else "today". */
function initialTab(): Tab {
  // Back from Google or an e-mail link: the account screen finishes the sign-in.
  if (isAuthReturn()) return "account";
  const id = window.location.hash.replace("#/", "").split("?")[0] ?? null;
  return isTab(id) ? id : (readStoredTab() ?? "today");
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

export function App() {
  const [tab, setTab] = useState<Tab>(initialTab);
  // Read once, at launch: the choices made on the way must not end the welcome before its last screen.
  const [welcome, setWelcome] = useState(needsWelcome);
  // Bumped when a planning link arrives while the app runs: the week opens afresh on it.
  const [weekKey, setWeekKey] = useState(0);
  const online = useOnline();
  useBackupSync();
  const updateReady = useUpdateReady();
  const backupCare = useBackupCare();
  const vaultCare = useVaultCare();
  // Must match the « À faire » list at the top of Moi.
  const notices = Number(updateReady) + Number(backupCare !== null) + Number(vaultCare);

  useEffect(() => {
    const onHash = () => {
      // A planning link opened while Copibus is already running (test of 2026-12-20: it was ignored until a reload).
      if (window.location.hash.includes("planning=")) {
        importPlanningFromUrl(todayForImport());
        setWeekKey((n) => n + 1);
      }
      const id = window.location.hash.replace("#/", "").split("?")[0] ?? null;
      setTab(isTab(id) ? id : "today");
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => storeTab(tab), [tab]);

  if (welcome && !signedIn() && (tab === "today" || tab === "week")) {
    return (
      <div className="shell">
        <header className="topbar">
          <span className="brand">Copibus</span>
          {!online && <span className="badge" role="status">Hors ligne</span>}
        </header>
        <main className="content welcome-content">
          <ErrorBoundary>
            <Welcome
              onDone={(hash) => {
                // Signing in is not the end of it: back without an account, the welcome is still there.
                if (hash !== "#/account") {
                  welcomeDone();
                  setWelcome(false);
                }
                window.location.hash = hash;
              }}
            />
          </ErrorBoundary>
        </main>
      </div>
    );
  }

  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand">Copibus</span>
        {!online && <span className="badge" role="status">Hors ligne</span>}
      </header>
      <UpdatePrompt quiet={tab === "me"} />
      <main className="content">
        {/* Keyed by tab: a crash on one screen must not lock the driver out of the others. */}
        <ErrorBoundary key={tab}>
          {(tab === "today" || tab === "week") && <NewDevice />}
          {tab === "today" && <Today />}
          {tab === "week" && <Week key={weekKey} />}
          {tab === "lines" && <Lines />}
          {tab === "discover" && <Discover />}
          {tab === "course" && <FreeCourse />}
          {tab === "gps" && <GoTo />}
          {tab === "scan" && (
            <Suspense fallback={<p className="muted">Chargement du scanner…</p>}>
              <Scanner />
            </Suspense>
          )}
          {tab === "me" && <Me />}
          {UNDER_ME.includes(tab) && (
            <Suspense fallback={<p className="muted">Chargement…</p>}>
              {tab === "account" && <Account />}
              {tab === "vault" && <Vault />}
              {tab === "privacy" && <Privacy />}
            </Suspense>
          )}
        </ErrorBoundary>
      </main>
      <nav className="tabbar" aria-label="Navigation principale">
        {TABS.slice(0, 2).map((t) => (
          <a key={t.id} href={`#/${t.id}`} className="tab" aria-current={tab === t.id || (t.id === "me" && UNDER_ME.includes(tab)) ? "page" : undefined}>
            <Icon d={t.icon} />
            <span>{t.label}</span>
          </a>
        ))}
        <Mascot />
        {TABS.slice(2).map((t) => (
          <a key={t.id} href={`#/${t.id}`} className="tab" aria-current={tab === t.id || (t.id === "me" && UNDER_ME.includes(tab)) ? "page" : undefined}>
            <span className="tab-icon">
              <Icon d={t.icon} />
              {t.id === "me" && notices > 0 && (
                <span className="tab-badge" aria-hidden="true">
                  {notices}
                </span>
              )}
            </span>
            <span>
              {t.label}
              {t.id === "me" && notices > 0 && <span className="sr-only"> ({notices} à faire)</span>}
            </span>
          </a>
        ))}
      </nav>
    </div>
  );
}
