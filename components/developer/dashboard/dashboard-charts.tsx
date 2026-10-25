"use client";

import { useState } from "react";

const hourlyData = [
  { time: "12 AM", volume: 20 },
  { time: "04 AM", volume: 55 },
  { time: "08 AM", volume: 45 },
  { time: "12 PM", volume: 95 },
  { time: "04 PM", volume: 65 },
  { time: "08 PM", volume: 85 },
  { time: "12 AM", volume: 30 },
];

const revenueSources = [
  { name: "Enterprise Plans", value: 55, color: "hsl(var(--accent-cyan))" },
  { name: "Professional Plans", value: 30, color: "hsl(var(--accent-magenta))" },
  { name: "Pay-as-you-go", value: 15, color: "hsl(var(--info))" },
];

export function DashboardCharts() {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  // Calculate SVG area path for hourly data
  const maxVolume = 100;
  const svgWidth = 500;
  const svgHeight = 160;
  const paddingX = 20;
  const paddingY = 20;
  const chartW = svgWidth - paddingX * 2;
  const chartH = svgHeight - paddingY * 2;

  const points = hourlyData.map((d, i) => {
    const x = paddingX + (i / (hourlyData.length - 1)) * chartW;
    const y = svgHeight - paddingY - (d.volume / maxVolume) * chartH;
    return { x, y, ...d };
  });

  const linePath = points.reduce((acc, p, i) => {
    if (i === 0) return `M ${p.x} ${p.y}`;
    const prev = points[i - 1];
    const cpX1 = prev.x + (p.x - prev.x) / 2;
    const cpY1 = prev.y;
    const cpX2 = prev.x + (p.x - prev.x) / 2;
    const cpY2 = p.y;
    return `${acc} C ${cpX1} ${cpY1}, ${cpX2} ${cpY2}, ${p.x} ${p.y}`;
  }, "");

  const areaPath = `${linePath} L ${points[points.length - 1].x} ${svgHeight - paddingY} L ${points[0].x} ${svgHeight - paddingY} Z`;

  return (
    <div className="grid gap-5 lg:grid-cols-[1.8fr_1fr]">
      {/* Hourly Volume Chart */}
      <div className="rounded-2xl border border-white/[0.06] bg-surface/70 p-4 sm:p-5 shadow-2xl overflow-hidden flex flex-col justify-between">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">Hourly Print Volume</h3>
            <p className="text-[10px] text-muted-foreground mt-0.5">24-hour job submission telemetry</p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wider text-success bg-success/10 px-2.5 py-1 rounded-full border border-success/20">
            <span className="size-1.5 rounded-full bg-success animate-pulse" />
            Live
          </span>
        </div>

        <div className="relative w-full aspect-[500/160] min-h-[140px] max-h-[200px]">
          <svg viewBox={`0 0 ${svgWidth} ${svgHeight}`} className="w-full h-full overflow-visible" preserveAspectRatio="none">
            <defs>
              <linearGradient id="areaGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--accent-cyan))" stopOpacity="0.25" />
                <stop offset="100%" stopColor="hsl(var(--accent-cyan))" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Grid lines */}
            {[0.25, 0.5, 0.75, 1].map((ratio) => (
              <line
                key={ratio}
                x1={paddingX}
                y1={svgHeight - paddingY - ratio * chartH}
                x2={svgWidth - paddingX}
                y2={svgHeight - paddingY - ratio * chartH}
                stroke="rgba(255,255,255,0.04)"
                strokeDasharray="4 4"
              />
            ))}

            {/* Area */}
            <path d={areaPath} fill="url(#areaGradient)" />

            {/* Line */}
            <path d={linePath} fill="none" stroke="hsl(var(--accent-cyan))" strokeWidth="2.5" strokeLinecap="round" />

            {/* Data points */}
            {points.map((p, i) => (
              <g key={i} className="cursor-pointer" onMouseEnter={() => setHoveredIndex(i)} onMouseLeave={() => setHoveredIndex(null)}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={hoveredIndex === i ? 5 : 3.5}
                  fill="hsl(var(--accent-cyan))"
                  stroke="#070a10"
                  strokeWidth="2"
                  className="transition-all duration-150"
                />
              </g>
            ))}
          </svg>

          {/* Time axis */}
          <div className="flex justify-between px-2 pt-1">
            {hourlyData.map((d, i) => (
              <span key={i} className={`text-[9px] font-bold font-mono transition-colors ${hoveredIndex === i ? "text-accent-cyan" : "text-muted-foreground"}`}>
                {d.time}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Revenue Source Breakdown */}
      <div className="rounded-2xl border border-white/[0.06] bg-surface/70 p-4 sm:p-5 shadow-2xl overflow-hidden flex flex-col justify-between">
        <div className="mb-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">SaaS Revenue Streams</h3>
          <p className="text-[10px] text-muted-foreground mt-0.5">Tier distribution</p>
        </div>

        {/* Progress bar stream representation */}
        <div className="space-y-3 py-2">
          {revenueSources.map((source) => (
            <div key={source.name} className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px]">
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full" style={{ backgroundColor: source.color }} />
                  <span className="font-semibold text-foreground">{source.name}</span>
                </div>
                <span className="font-mono font-bold text-muted-foreground">{source.value}%</span>
              </div>
              <div className="h-2 w-full bg-white/[0.04] rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${source.value}%`,
                    backgroundColor: source.color,
                  }}
                />
              </div>
            </div>
          ))}
        </div>

        <div className="pt-2 border-t border-white/[0.04] flex items-center justify-between text-[10px] text-muted-foreground">
          <span>Target Margin</span>
          <span className="font-mono font-bold text-success">84.2% Net</span>
        </div>
      </div>
    </div>
  );
}
