import React, { useRef, useEffect, useCallback, KeyboardEvent, ClipboardEvent } from "react";
import { Link, Terminal, Copy } from "lucide-react";
import { PairIllustration } from "../assets/PairIllustration";

const PAIR_LEN = 6;

interface Props {
  pairing: string;
  err: string;
  onPairingChange: (val: string) => void;
  onPair: () => void;
  onCopy: (text: string) => void;
  copied: string;
}

export function PairScreen({ pairing, err, onPairingChange, onPair, onCopy, copied }: Props) {
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length: PAIR_LEN }, (_, i) => {
    const ch = pairing[i];
    return ch && /\d/.test(ch) ? ch : "";
  });

  // Auto-focus first box on mount
  useEffect(() => {
    inputRefs.current[0]?.focus();
  }, []);

  const commit = useCallback((arr: string[]) => {
    const joined = arr.map((c) => c || " ").join("");
    onPairingChange(joined.trim() === "" ? "" : joined);
  }, [onPairingChange]);

  const handleDigit = useCallback((idx: number, val: string) => {
    const ch = val.replace(/\D/g, "").slice(-1);
    const arr = [...digits];
    arr[idx] = ch;
    commit(arr);
    if (ch && idx < PAIR_LEN - 1) inputRefs.current[idx + 1]?.focus();
  }, [digits, commit]);

  const handleKey = useCallback((idx: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      if (digits[idx]) {
        e.preventDefault();
        const arr = [...digits];
        arr[idx] = "";
        commit(arr);
      } else if (idx > 0) {
        e.preventDefault();
        const arr = [...digits];
        arr[idx - 1] = "";
        commit(arr);
        inputRefs.current[idx - 1]?.focus();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (pairing.replace(/\D/g, "").length === PAIR_LEN) onPair();
    } else if (e.key === "ArrowLeft" && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    } else if (e.key === "ArrowRight" && idx < PAIR_LEN - 1) {
      inputRefs.current[idx + 1]?.focus();
    }
  }, [digits, commit, pairing, onPair]);

  const handlePaste = useCallback((e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const paste = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, PAIR_LEN);
    onPairingChange(paste);
    const focusIdx = Math.min(paste.length, PAIR_LEN - 1);
    setTimeout(() => inputRefs.current[focusIdx]?.focus(), 0);
  }, [onPairingChange]);

  const cmdText = "python -m bauth_mcp";
  const filled = pairing.replace(/\D/g, "").length === PAIR_LEN;

  return (
    <div className="pair-screen">
      <PairIllustration className="pair-illustration" />
      <h1 className="pair-title">Pair with B-Auth Bridge</h1>
      <p className="pair-subtitle">Connect your local bridge to securely share browser content with AI agents.</p>

      <div className="pair-code-row" role="group" aria-label="Pairing code">
        {digits.map((d, i) => (
          <input
            key={i}
            ref={(el) => { inputRefs.current[i] = el; }}
            className="pair-code-input"
            type="text"
            inputMode="numeric"
            maxLength={1}
            value={d}
            onChange={(e) => handleDigit(i, e.target.value)}
            onKeyDown={(e) => handleKey(i, e)}
            onPaste={handlePaste}
            aria-label={`Digit ${i + 1}`}
            autoComplete="off"
          />
        ))}
      </div>

      {err && <p className="pair-error" role="alert">{err}</p>}

      <button
        className="btn-primary"
        onClick={onPair}
        disabled={!filled}
        style={{ maxWidth: 280 }}
      >
        <Link size={18} />
        Pair
      </button>

      <button
        className="pair-cmd-chip"
        onClick={() => onCopy(cmdText)}
        aria-label={`Copy command: ${cmdText}`}
      >
        <Terminal size={14} />
        <span>{copied === cmdText ? "Copied!" : cmdText}</span>
        <Copy size={14} />
      </button>
    </div>
  );
}
