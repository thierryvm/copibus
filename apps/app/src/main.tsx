import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { importPlanningFromUrl } from "./planning.ts";
import "./styles.css";

// A planning link (…#/week?planning=…) is saved before the first screen reads the choices.
importPlanningFromUrl();

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
