import { useEffect, useState } from "react";
import { UpdatePrompt } from "./UpdatePrompt.tsx";
import { useOnline } from "./useOnline.ts";

type Tab = "today" | "map" | "lines" | "me";

const TABS: readonly { id: Tab; label: string; icon: string }[] = [
  { id: "today", label: "Aujourd'hui", icon: "M4 6h16M4 12h16M4 18h10" },
  { id: "map", label: "Carte", icon: "M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14m6-12v14" },
  { id: "lines", label: "Lignes", icon: "M5 4v16M5 8h8a4 4 0 0 1 0 8H5" },
  { id: "me", label: "Moi", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0" },
];

const TAB_KEY = "copibus.tab";

function isTab(id: string | null): id is Tab {
  return TABS.some((t) => t.id === id);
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
  const id = window.location.hash.replace("#/", "");
  return isTab(id) ? id : (readStoredTab() ?? "today");
}

/** Milliseconds until the next local midnight (plus a small margin). */
function msUntilMidnight(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() - now.getTime() + 1000;
}

/** Current date, refreshed at local midnight so a PWA left open shows the right day. */
function useToday(): Date {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setTimeout(() => setToday(new Date()), msUntilMidnight(today));
    const onVisible = () => {
      if (document.visibilityState === "visible" && new Date().toDateString() !== today.toDateString()) {
        setToday(new Date());
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [today]);
  return today;
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

const dateFormat = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long" });

function Today() {
  const today = useToday();
  return (
    <section aria-labelledby="today-title">
      <p className="eyebrow">{dateFormat.format(today)}</p>
      <h1 id="today-title">Mon service</h1>
      <div className="card">
        <p className="muted">Le service du jour arrive dans la prochaine version.</p>
      </div>
    </section>
  );
}

function Placeholder({ title, text }: { title: string; text: string }) {
  return (
    <section aria-labelledby="ph-title">
      <h1 id="ph-title">{title}</h1>
      <div className="card">
        <p className="muted">{text}</p>
      </div>
    </section>
  );
}

function Me() {
  return (
    <section aria-labelledby="me-title">
      <h1 id="me-title">Moi</h1>
      <div className="card">
        <p>Copibus est une application indépendante, non affiliée au TEC ni à Keolis.</p>
        <p className="muted">Horaires et arrêts : données ouvertes du TEC (GTFS). Fonds de carte : © les contributeurs OpenStreetMap.</p>
        <p className="muted">Version {__APP_VERSION__}</p>
      </div>
    </section>
  );
}

export function App() {
  const [tab, setTab] = useState<Tab>(initialTab);
  const online = useOnline();

  useEffect(() => {
    const onHash = () => {
      const id = window.location.hash.replace("#/", "");
      setTab(isTab(id) ? id : "today");
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => storeTab(tab), [tab]);

  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand">Copibus</span>
        {!online && <span className="badge" role="status">Hors ligne</span>}
      </header>
      <UpdatePrompt />
      <main className="content">
        {tab === "today" && <Today />}
        {tab === "map" && <Placeholder title="Carte" text="La carte hors ligne du réseau de Banneux arrive bientôt." />}
        {tab === "lines" && <Placeholder title="Lignes" text="Les lignes 64, 65, 362 et 465 arrivent dans la prochaine version." />}
        {tab === "me" && <Me />}
      </main>
      <nav className="tabbar" aria-label="Navigation principale">
        {TABS.slice(0, 2).map((t) => (
          <a key={t.id} href={`#/${t.id}`} className="tab" aria-current={tab === t.id ? "page" : undefined}>
            <Icon d={t.icon} />
            <span>{t.label}</span>
          </a>
        ))}
        <button type="button" className="eve" aria-label="EVE, assistante vocale (bientôt)" disabled>
          EVE
        </button>
        {TABS.slice(2).map((t) => (
          <a key={t.id} href={`#/${t.id}`} className="tab" aria-current={tab === t.id ? "page" : undefined}>
            <Icon d={t.icon} />
            <span>{t.label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
