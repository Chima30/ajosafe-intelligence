"use client";

import React from "react";

export type StampVariant = "PAID" | "CLEARED" | "VERIFIED" | "BLOCKED" | "REFUSED";

interface InkStampProps {
  label: StampVariant;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Physical rotated ink stamp.
 * Render ONLY when a real onchain result or verified state has occurred.
 */
export function InkStamp({ label, size = "md", className = "" }: InkStampProps) {
  const isPositive = label === "PAID" || label === "CLEARED" || label === "VERIFIED";
  const tone = isPositive
    ? "border-stampGreen text-stampGreen bg-stampGreenWash/70"
    : "border-stampRed text-stampRed bg-stampRedWash/70";
  const sizing =
    size === "sm"
      ? "px-2 py-0.5 text-[10px] border-[1.5px]"
      : "px-2.5 py-1 text-xs border-2";

  return (
    <span
      className={`stamp-land inline-block -rotate-3 select-none font-mono font-semibold tracking-wider ${tone} ${sizing} ${className}`}
    >
      {label}
    </span>
  );
}
