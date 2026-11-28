import React, { useRef, useCallback, KeyboardEvent, ClipboardEvent } from "react";
import { Link, Sparkles, Terminal, Copy } from "lucide-react";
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
  const digits = pairing.padEnd(PAIR_LEN, "").split("").slice(0, PAIR_LEN);

  const handleDigit = useCallback((idx: number, val: string) => {
    const ch = val.replace(/\D/g, "").slice(-1);
    const arr = [...digits];
    arr[idx] = ch;
    onPairingChange(arr.join(""));
    if (ch && idx < PAIR_LEN - 1) inputRefs.current[idx + 1]?.focus();
  }, [digits, onPairingChange]);

  const handleKey = useCallback((idx: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[idx] && idx > 0) {
      const arr = [...digits];
      arr[idx - 1] = "";
      onPairingChange(arr.join(""));
      inputRefs.current[idx - 1]?.focus();
    }
  }, [digits, onPairingChange]);

  const handlePaste = useCallback((e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const paste = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, PAIR_LEN);
    onPairingChange(paste);
    const focusIdx = Math.min(paste.length, PAIR_LEN - 1);
    setTimeout(() => inputRefs.current[focusIdx]?.focus(), 0);
  }, [onPairingChange]);

  const cmdText = "python -m bauth_mcp";

  return (
    <div className="pair-screen">
      <PairIllustration className="pair-illustration" />
      <h1 className="pair-title">Pair with B-Auth Bridge</h1>
      <p className="pair-subtitle">Connect your local bridge to securely share browser content with AI agents.</p>

      <div className="pair-code-row">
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
            onPaste={i === 0 ? handlePaste : undefined}
            aria-label={`Digit ${i + 1}`}
          />
        ))}
      </div>

      <button
        className="btn-primary"
        onClick={onPair}
        disabled={pairing.replace(/\D/g, "").length !== PAIR_LEN}
        style={{ maxWidth: 280 }}
      >
        <Link size={18} />
        Pair
      </button>

      {err && <p className="err">{err}</p>}

      <button
        className="pair-cmd-chip"
        onClick={() => onCopy(cmdText)}
        aria-label={`Copy command: ${cmdText}`}
      >
        <Terminal size={14} />
        {cmdText}
        <Copy size={14} />
      </button>
    </div>
  );
}
