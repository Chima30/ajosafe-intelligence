"use client";

import React from "react";

export interface CircleRingMember {
  slot: number;
  label: string;
  paid?: boolean;
  isCollector?: boolean;
  defaulted?: boolean;
}

interface CircleRingProps {
  members: CircleRingMember[];
  centerTop: string;
  centerBottom: string;
  caption?: string;
}

/**
 * The single visual motif of AjoSafe: members arranged around a collector's rotation ring,
 * with the current collector ringed in ink and paid members ticked in deep green.
 */
export function CircleRing({
  members,
  centerTop,
  centerBottom,
  caption,
}: CircleRingProps) {
  const count = Math.max(members.length, 3);
  const cx = 180;
  const cy = 152;
  const radius = 84;

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox="0 0 360 310"
        className="h-60 w-full max-w-[320px] sm:h-64"
        role="img"
        aria-label={`Ajo rotation ring with ${members.length} members`}
      >
        {/* Outer dashed ledger ring */}
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke="#151412"
          strokeWidth="1.25"
          strokeDasharray="4 4"
        />
        {/* Inner quiet ring */}
        <circle
          cx={cx}
          cy={cy}
          r={52}
          fill="#FCF9F2"
          stroke="#D5CCB9"
          strokeWidth="1"
        />

        {/* Center ledger reading */}
        <text
          x={cx}
          y={cy - 6}
          textAnchor="middle"
          className="fill-inkMuted font-mono text-[10px]"
        >
          {centerTop}
        </text>
        <text
          x={cx}
          y={cy + 14}
          textAnchor="middle"
          className="fill-ink font-mono text-[14px] font-semibold"
        >
          {centerBottom}
        </text>

        {/* Member nodes positioned clockwise starting at 12 o'clock */}
        {members.map((m, idx) => {
          const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / count;
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          const x = cx + radius * cos;
          const y = cy + radius * sin;

          const nodeFill = m.isCollector ? "#151412" : "#FCF9F2";
          const nodeStroke = m.defaulted
            ? "#991B1B"
            : m.paid
            ? "#14532D"
            : "#151412";
          const textFill = m.isCollector ? "#FCF9F2" : "#151412";

          // Position labels cleanly clear of the r=22 outer collector ring
          let lx = x;
          let ly = y;
          let anchor: "start" | "middle" | "end" = "middle";

          if (sin < -0.5) {
            // Top sector
            ly = y - 28;
            anchor = "middle";
          } else if (sin > 0.5) {
            // Bottom sector: place well below the node circle
            ly = y + 34;
            anchor = "middle";
          } else if (cos >= 0) {
            // Right sector
            lx = x + 26;
            ly = y + 4;
            anchor = "start";
          } else {
            // Left sector
            lx = x - 26;
            ly = y + 4;
            anchor = "end";
          }

          return (
            <g key={`${m.slot}-${m.label}`}>
              {m.isCollector && (
                <circle
                  cx={x}
                  cy={y}
                  r={22}
                  fill="none"
                  stroke="#151412"
                  strokeWidth="1"
                />
              )}
              <circle
                cx={x}
                cy={y}
                r={17}
                fill={nodeFill}
                stroke={nodeStroke}
                strokeWidth={m.isCollector || m.paid || m.defaulted ? 2 : 1.25}
              />
              <text
                x={x}
                y={y + 4}
                textAnchor="middle"
                fill={textFill}
                className="font-mono text-[11px] font-semibold"
              >
                {m.paid ? "✓" : m.defaulted ? "×" : `#${m.slot}`}
              </text>
              <text
                x={lx}
                y={ly}
                textAnchor={anchor}
                className="fill-inkSecondary font-mono text-[10px]"
              >
                {m.label}
              </text>
            </g>
          );
        })}
      </svg>
      {caption && (
        <p className="mt-1 text-center font-mono text-[11px] text-inkMuted">{caption}</p>
      )}
    </div>
  );
}
