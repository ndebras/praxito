import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { bootStep } from "./app/boot";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");
bootStep("code");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Installable app (PWA). Not in development, where Vite serves the files.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
