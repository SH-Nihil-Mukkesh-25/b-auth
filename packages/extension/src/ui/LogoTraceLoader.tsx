/**
 * Logo trace loader: a short stroke segment loops around the logo outline while work is in progress; when it is
 * complete the outline closes and the filled mark fades in. Uses currentColor, so colour comes from className.
 */
import React, { useEffect, useRef, useState } from "react";
import { FILL_PATHS, LOGO_VIEW_BOX, TRACE_PATH } from "./logo-paths";

type LogoTraceLoaderProps = {
  loading?: boolean;
  isComplete?: boolean;
  size?: number;
  strokeWidth?: number;
  loopDurationSeconds?: number;
  fillFadeSeconds?: number;
  className?: string;
  ariaLabel?: string;
  onDone?: () => void;
};

type LoaderPhase = "loop" | "closingOutline" | "fadingFill" | "done";

const CLOSE_SECONDS = 0.45;

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function LogoTraceLoader({
  loading = true,
  isComplete = false,
  size = 56,
  strokeWidth = 3,
  loopDurationSeconds = 1.4,
  fillFadeSeconds = 0.35,
  className,
  ariaLabel = "Loading",
  onDone,
}: LogoTraceLoaderProps) {
  const finished = isComplete || !loading;
  const [phase, setPhase] = useState<LoaderPhase>(() => (finished && prefersReducedMotion() ? "done" : "loop"));
  const doneCalled = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const callDone = () => {
    if (doneCalled.current) return;
    doneCalled.current = true;
    onDoneRef.current?.();
  };

  // Loop -> close the outline -> fade the fill in -> done. Timers, not animation events, drive the phases, so the
  // component never waits on an SVG callback that might not fire.
  useEffect(() => {
    if (!finished) {
      if (phase !== "loop") { doneCalled.current = false; setPhase("loop"); }
      return;
    }
    if (prefersReducedMotion()) { setPhase("done"); callDone(); return; }
    if (phase === "loop") { setPhase("closingOutline"); return; }
    if (phase === "closingOutline") {
      const t = window.setTimeout(() => setPhase("fadingFill"), CLOSE_SECONDS * 1000);
      return () => window.clearTimeout(t);
    }
    if (phase === "fadingFill") {
      const t = window.setTimeout(() => { setPhase("done"); callDone(); }, fillFadeSeconds * 1000 + 30);
      return () => window.clearTimeout(t);
    }
    if (phase === "done") callDone();
  }, [finished, phase, fillFadeSeconds]);

  return (
    <svg
      role="status"
      aria-label={ariaLabel}
      aria-busy={phase !== "done"}
      viewBox={LOGO_VIEW_BOX}
      width={size}
      height={size}
      className={className}
      style={{ flex: "none" }}
    >
      <g opacity="0.18">
        <path d={TRACE_PATH} fill="none" stroke="currentColor" strokeWidth={Math.max(1, strokeWidth / 2)} strokeLinejoin="round" />
      </g>

      {phase === "loop" ? (
        <path
          d={TRACE_PATH}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          strokeDasharray="0.16 0.84"
          style={{ animation: `logo-trace-loader-loop ${loopDurationSeconds}s linear infinite` }}
        />
      ) : null}

      {phase !== "loop" ? (
        <path
          d={TRACE_PATH}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          strokeDasharray="1 1"
          style={{ strokeDashoffset: 0, animation: `logo-trace-loader-close ${CLOSE_SECONDS}s ease-out both` }}
        />
      ) : null}

      {phase === "fadingFill" || phase === "done"
        ? FILL_PATHS.map((path) => (
            <path
              key={path}
              d={path}
              fill="currentColor"
              fillRule="evenodd"
              style={{ animation: phase === "fadingFill" ? `logo-trace-loader-fill ${fillFadeSeconds}s ease-out both` : undefined }}
            />
          ))
        : null}
    </svg>
  );
}
