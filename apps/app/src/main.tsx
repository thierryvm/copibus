import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { browserOfflineData } from "./offlineData.ts";
import { importPlanningFromUrl, todayForImport } from "./planning.ts";
import { restoreScreenOn } from "./ScreenOn.tsx";
import { noteClosedMidLine } from "./voiceLog.ts";
import "./fonts.css";
import "./styles.css";

// A planning link (…#/week?planning=…) is saved before the first screen reads the choices.
importPlanningFromUrl(todayForImport());

// Asks the browser not to clear this app's data when the phone is short on space (ADR 0018).
// Installed apps usually get it; a refusal changes nothing, the account backup is the safety net.
void navigator.storage?.persist?.().catch(() => undefined);

// First visit: the services are kept for a dead zone before the service worker takes over.
void browserOfflineData().catch(() => undefined);

restoreScreenOn();

// Before Ève speaks again: a line still open means the phone closed the app in the middle of it.
noteClosedMidLine();

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
