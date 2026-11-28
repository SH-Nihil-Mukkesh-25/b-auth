import React from "react";

/** Terracotta card with white padlock + peach chain tile, matching the mock. */
export function PairIllustration({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 180 160" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Pair illustration">
      <defs>
        <filter id="pairShadow" x="-10%" y="-5%" width="130%" height="130%">
          <feDropShadow dx="0" dy="4" stdDeviation="8" floodColor="#c06020" floodOpacity="0.15" />
        </filter>
        <linearGradient id="cardGrad" x1="20" y1="10" x2="130" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f0a060" />
          <stop offset="100%" stopColor="#d4702c" />
        </linearGradient>
        <linearGradient id="chainGrad" x1="100" y1="85" x2="160" y2="145" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fce0c0" />
          <stop offset="100%" stopColor="#f5c89a" />
        </linearGradient>
      </defs>

      {/* Main terracotta card */}
      <rect x="15" y="8" width="120" height="110" rx="22" fill="url(#cardGrad)" filter="url(#pairShadow)" />

      {/* Padlock shackle */}
      <path d="M62 52V40a14 14 0 0 1 28 0v12" stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" />

      {/* Padlock body */}
      <rect x="55" y="52" width="42" height="34" rx="8" fill="#fff" opacity="0.95" />

      {/* Keyhole */}
      <circle cx="76" cy="65" r="4.5" fill="#d4702c" />
      <rect x="74" y="68" width="4" height="8" rx="2" fill="#d4702c" />

      {/* Chain / link tile (bottom-right, overlapping) */}
      <rect x="100" y="85" width="65" height="55" rx="16" fill="url(#chainGrad)" filter="url(#pairShadow)" />

      {/* Chain link icon inside tile */}
      <path d="M125 106a7 7 0 0 1 7 7v0a7 7 0 0 1-7 7h-4a7 7 0 0 1-7-7v0a7 7 0 0 1 7-7h4z"
            stroke="#d4702c" strokeWidth="2.5" fill="none" />
      <path d="M139 106a7 7 0 0 1 7 7v0a7 7 0 0 1-7 7h-4a7 7 0 0 1-7-7v0a7 7 0 0 1 7-7h4z"
            stroke="#d4702c" strokeWidth="2.5" fill="none" />
      <line x1="128" y1="113" x2="132" y2="113" stroke="#d4702c" strokeWidth="2.5" strokeLinecap="round" />

      {/* Decorative small circles */}
      <circle cx="22" cy="135" r="4" fill="#fde8d0" opacity="0.6" />
      <circle cx="155" cy="20" r="3" fill="#fde8d0" opacity="0.5" />
      <circle cx="8" cy="60" r="2.5" fill="#f5c89a" opacity="0.4" />
    </svg>
  );
}
