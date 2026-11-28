import React from "react";

/** Isometric padlock + shield illustration for the Pair screen. */
export function PairIllustration({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 200 180" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Pair illustration">
      {/* Back card */}
      <rect x="30" y="20" width="140" height="120" rx="20" fill="#fde8d0" />
      {/* Front card */}
      <rect x="45" y="35" width="110" height="95" rx="16" fill="#f5c89a" />
      {/* Padlock body */}
      <rect x="75" y="65" width="50" height="40" rx="8" fill="#d4702c" />
      {/* Padlock shackle */}
      <path d="M82 65V52a18 18 0 0 1 36 0v13" stroke="#d4702c" strokeWidth="6" fill="none" strokeLinecap="round" />
      {/* Keyhole */}
      <circle cx="100" cy="82" r="5" fill="#fff" />
      <rect x="98" y="85" width="4" height="10" rx="2" fill="#fff" />
      {/* Chain links */}
      <ellipse cx="58" cy="110" rx="10" ry="6" stroke="#e8954a" strokeWidth="3" fill="none" />
      <ellipse cx="142" cy="110" rx="10" ry="6" stroke="#e8954a" strokeWidth="3" fill="none" />
      {/* Decorative dots */}
      <circle cx="40" cy="50" r="3" fill="#f09040" opacity="0.5" />
      <circle cx="160" cy="50" r="3" fill="#f09040" opacity="0.5" />
      <circle cx="100" cy="155" r="4" fill="#fde8d0" />
    </svg>
  );
}
