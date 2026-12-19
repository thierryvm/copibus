import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { importPlanningFromUrl } from "./planning.ts";
import "./fonts.css";
import "./styles.css";

// A planning link (…#/week?planning=…) is saved before the first screen reads the choices.
const now = new Date();
importPlanningFromUrl(`${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`);

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
