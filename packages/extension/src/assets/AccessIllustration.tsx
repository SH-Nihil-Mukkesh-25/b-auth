import React from "react";

/** Isometric overlapping cards + padlock for the Access screen. */
export function AccessIllustration({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width={96}
      height={96}
      style={{ flex: "none" }}
      viewBox="0 0 120 110"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Access illustration"
    >
      {/* Back card */}
      <rect x="20" y="10" width="80" height="65" rx="12" fill="#fde8d0" transform="rotate(-5 60 42)" />
      {/* Front card */}
      <rect x="25" y="18" width="75" height="60" rx="10" fill="#f5c89a" transform="rotate(3 62 48)" />
      {/* Padlock */}
      <rect x="43" y="40" width="34" height="28" rx="6" fill="#d4702c" />
      <path d="M48 40v-8a12 12 0 0 1 24 0v8" stroke="#d4702c" strokeWidth="4" fill="none" strokeLinecap="round" />
      {/* Keyhole */}
      <circle cx="60" cy="52" r="3.5" fill="#fff" />
      <rect x="58.5" y="54" width="3" height="7" rx="1.5" fill="#fff" />
      {/* Shield outline */}
      <path d="M60 85 C45 80 38 72 38 60h44c0 12-7 20-22 25z" stroke="#e8954a" strokeWidth="2" fill="none" opacity="0.4" />
    </svg>
  );
}
