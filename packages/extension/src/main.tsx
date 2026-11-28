import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/600.css";
import "@fontsource/jetbrains-mono/700.css";
import { installChromeMock } from "./mock-chrome";
import { App } from "./App";
import "./styles.css";

if (import.meta.env.DEV && new URLSearchParams(window.location.search).get("mock") === "1") {
  installChromeMock();
}

createRoot(document.getElementById("root")!).render(<App />);
