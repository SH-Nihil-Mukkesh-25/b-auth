import React from "react";

/** Chip / star illustration for the Nano feature card. */
export function NanoIllustration({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width={96}
      height={96}
      style={{ flex: "none" }}
      viewBox="0 0 80 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Nano illustration"
    >
      {/* Cube body */}
      <path d="M40 15 L65 30 L65 55 L40 70 L15 55 L15 30 Z" fill="#f5c89a" />
      <path d="M40 15 L65 30 L40 45 L15 30 Z" fill="#fde8d0" />
      <path d="M40 45 L65 30 L65 55 L40 70 Z" fill="#e8954a" />
      <path d="M40 45 L15 30 L15 55 L40 70 Z" fill="#d4702c" />
      {/* Star */}
      <path d="M40 22 L42.5 30 L50 30 L44 35 L46 43 L40 38 L34 43 L36 35 L30 30 L37.5 30 Z" fill="#fff" opacity="0.9" />
      {/* Circuit lines */}
      <line x1="10" y1="40" x2="15" y2="40" stroke="#e8954a" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="65" y1="40" x2="70" y2="40" stroke="#e8954a" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="40" r="2" fill="#f09040" opacity="0.6" />
      <circle cx="72" cy="40" r="2" fill="#f09040" opacity="0.6" />
    </svg>
  );
}
