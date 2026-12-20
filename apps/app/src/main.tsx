import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { importPlanningFromUrl, todayForImport } from "./planning.ts";
import "./fonts.css";
import "./styles.css";

// A planning link (…#/week?planning=…) is saved before the first screen reads the choices.
importPlanningFromUrl(todayForImport());

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
