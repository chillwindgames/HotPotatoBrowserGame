import { render } from "preact";
import { App } from "./app.tsx";
import { watchViewport } from "./viewport.ts";
import "./styles.css";

// Before the first render, so the layout fits the visible screen from the start.
watchViewport();

const root = document.getElementById("app")!;
// Preact takes over the pre-rendered landing markup in place, so the title and potato never blink.
render(<App />, root);

type ScriptUrlPolicy = { createScriptURL: (url: string) => string };
type TrustedTypesApi = { createPolicy: (name: string, rules: ScriptUrlPolicy) => ScriptUrlPolicy };

/** The page's only Trusted Types policy (see the CSP): it allows exactly one script URL. */
function serviceWorkerUrl(): string {
  const tt = (window as unknown as { trustedTypes?: TrustedTypesApi }).trustedTypes;
  const allow = (url: string) => {
    if (url !== "/sw.js") throw new TypeError("Script URL not allowed");
    return url;
  };
  return tt ? tt.createPolicy("hp-sw", { createScriptURL: allow }).createScriptURL("/sw.js") : "/sw.js";
}

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(serviceWorkerUrl()).catch(() => {});
  });
}
