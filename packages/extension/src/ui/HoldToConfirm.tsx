/**
 * Hold-to-confirm button: replaces the browser confirm() dialog for destructive actions (stopping a code).
 * Ported from the user's component; Tailwind classes replaced with .hold-* classes in styles.css.
 */
import React, {
  type ComponentPropsWithoutRef, type KeyboardEvent, type PointerEvent, type ReactNode,
  useCallback, useEffect, useRef, useState,
} from "react";

function useReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  });

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handleChange = () => setReducedMotion(mediaQuery.matches);
    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, []);

  return reducedMotion;
}

type HoldToConfirmButtonProps = Omit<ComponentPropsWithoutRef<"button">, "children" | "onClick"> & {
  children?: ReactNode;
  confirmedContent?: ReactNode;
  duration?: number;
  onConfirm: (input: ConfirmationInput) => void;
  resetAfter?: number;
};
type HoldStatus = "confirmed" | "holding" | "idle";
export type ConfirmationInput = "keyboard" | "pointer";

const CheckIcon = () => (
  <svg aria-hidden="true" width="15" height="15" viewBox="0 0 256 256" fill="currentColor">
    <path d="M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z" />
  </svg>
);

export function HoldToConfirmButton({
  children = "Hold to confirm", className, confirmedContent, disabled, duration = 1600, onConfirm, resetAfter = 1800, ...buttonProps
}: HoldToConfirmButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const confirmTimerRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const inputModeRef = useRef<ConfirmationInput>("pointer");
  const isHoldingRef = useRef(false);
  const [inputMode, setInputMode] = useState<ConfirmationInput | null>(null);
  const [status, setStatus] = useState<HoldStatus>("idle");
  const shouldReduceMotion = useReducedMotion();

  const clearConfirmTimer = useCallback(() => {
    if (confirmTimerRef.current === null) return;
    window.clearTimeout(confirmTimerRef.current);
    confirmTimerRef.current = null;
  }, []);

  const completeHold = useCallback(() => {
    if (!isHoldingRef.current) return;
    isHoldingRef.current = false;
    activePointerIdRef.current = null;
    clearConfirmTimer();
    setStatus("confirmed");
    onConfirm(inputModeRef.current);
    if (resetAfter > 0) {
      resetTimerRef.current = window.setTimeout(() => { setStatus("idle"); resetTimerRef.current = null; }, resetAfter);
    }
  }, [clearConfirmTimer, onConfirm, resetAfter]);

  const cancelHold = useCallback(() => {
    if (!isHoldingRef.current) return;
    isHoldingRef.current = false;
    activePointerIdRef.current = null;
    clearConfirmTimer();
    setStatus("idle");
  }, [clearConfirmTimer]);

  const startHold = useCallback((input: ConfirmationInput) => {
    if (disabled || status === "confirmed" || isHoldingRef.current) return;
    if (resetTimerRef.current !== null) { window.clearTimeout(resetTimerRef.current); resetTimerRef.current = null; }
    inputModeRef.current = input;
    setInputMode(input);
    isHoldingRef.current = true;
    setStatus("holding");
    confirmTimerRef.current = window.setTimeout(completeHold, duration);
  }, [completeHold, disabled, duration, status]);

  useEffect(() => () => {
    clearConfirmTimer();
    if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
  }, [clearConfirmTimer]);
  useEffect(() => { if (disabled) cancelHold(); }, [cancelHold, disabled]);

  function releasePointerCapture(pointerId: number) {
    const button = buttonRef.current;
    if (button?.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
  }
  function handlePointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || disabled) return;
    activePointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    startHold("pointer");
  }
  function handlePointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (!isHoldingRef.current || activePointerIdRef.current !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const pad = 8;
    const isOutside = event.clientX < rect.left - pad || event.clientX > rect.right + pad || event.clientY < rect.top - pad || event.clientY > rect.bottom + pad;
    if (isOutside) { cancelHold(); releasePointerCapture(event.pointerId); }
  }
  function handlePointerEnd(event: PointerEvent<HTMLButtonElement>) {
    if (activePointerIdRef.current !== event.pointerId) return;
    cancelHold();
    releasePointerCapture(event.pointerId);
  }
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    startHold("keyboard");
  }
  function handleKeyUp(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    cancelHold();
  }

  const isConfirmed = status === "confirmed";
  const isHolding = status === "holding";
  const overlayStyle = {
    clipPath: isHolding ? "inset(0 0 0 0)" : "inset(0 100% 0 0)",
    transitionDuration: shouldReduceMotion || inputMode === "keyboard" ? "0ms" : isHolding ? `${duration}ms` : "180ms",
    transitionProperty: "clip-path",
    transitionTimingFunction: isHolding ? "linear" : "cubic-bezier(0.23, 1, 0.32, 1)",
  };

  return (
    <button
      {...buttonProps}
      aria-busy={isHolding}
      className={["hold-btn", isConfirmed && "hold-btn--confirmed", className].filter(Boolean).join(" ")}
      data-input={inputMode ?? undefined}
      disabled={disabled}
      onBlur={cancelHold}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onLostPointerCapture={cancelHold}
      onPointerCancel={handlePointerEnd}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      ref={buttonRef}
      type="button"
    >
      {isConfirmed ? (
        <span className="hold-label">{confirmedContent ?? (<><CheckIcon />Confirmed</>)}</span>
      ) : (
        <>
          <span className="hold-label">{children}</span>
          <span aria-hidden="true" className="hold-fill" style={overlayStyle}>{children}</span>
        </>
      )}
    </button>
  );
}
