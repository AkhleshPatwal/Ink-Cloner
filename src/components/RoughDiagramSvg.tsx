import React, { useMemo } from "react";
import type { DiagramSpec, HandwritingProfile } from "../types/notes";
import { buildSketchySvgDiagram } from "../lib/sketchSvgEngine";

interface RoughDiagramSvgProps {
  diagram: DiagramSpec;
  profile: HandwritingProfile;
  seedKey: string;
  width?: number;
  height?: number;
  showRuledLines?: boolean;
  className?: string;
}

export const RoughDiagramSvg: React.FC<RoughDiagramSvgProps> = ({
  diagram,
  profile,
  seedKey,
  width = 760,
  height = 330,
  showRuledLines = true,
  className = "",
}) => {
  const built = useMemo(
    () =>
      buildSketchySvgDiagram(
        diagram,
        16,
        10,
        width - 32,
        height - 20,
        profile,
        seedKey
      ),
    [diagram, profile, seedKey, width, height]
  );

  const ruleYs = useMemo(() => {
    if (!showRuledLines) return [];
    const ys: number[] = [];
    for (let y = 40; y < height - 10; y += 38) {
      ys.push(y);
    }
    return ys;
  }, [showRuledLines, height]);

  const renderLabelRun = (
    run: ReturnType<typeof buildSketchySvgDiagram>["titleRun"],
    keyPrefix: string
  ) => {
    const skew = -run.slantDeg;
    return (
      <g key={keyPrefix}>
        {run.glyphs.map((g, gi) => (
          <text
            key={`${keyPrefix}-${gi}`}
            x={g.x}
            y={g.y}
            fontFamily={run.fontFamily}
            fontSize={run.fontSize}
            fill={run.color}
            fillOpacity={g.opacity}
            transform={`rotate(${g.rotate.toFixed(2)} ${g.x.toFixed(
              2
            )} ${g.y.toFixed(2)}) skewX(${skew.toFixed(2)})`}
          >
            {g.char}
          </text>
        ))}
      </g>
    );
  };

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={className}
      role="img"
      aria-label={`Hand-sketched SVG diagram: ${diagram.title}`}
    >
      {showRuledLines && <rect width={width} height={height} fill="#fcfaf2" />}
      {ruleYs.map((y) => (
        <line
          key={y}
          x1={0}
          y1={y}
          x2={width}
          y2={y}
          stroke="#d5e4f5"
          strokeWidth={1}
        />
      ))}

      {/* Sketchy Double-Pass Pen Strokes */}
      {built.strokes.map((s, idx) => (
        <path
          key={`stroke-${idx}`}
          d={s.d}
          fill="none"
          stroke={s.stroke}
          strokeWidth={s.strokeWidth}
          strokeOpacity={s.opacity}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={s.dashed ? "8 6" : undefined}
        />
      ))}

      {/* Hand-lettered Title, Node Labels & Caption */}
      {renderLabelRun(built.titleRun, "title")}
      {built.labels.map((lbl, idx) => renderLabelRun(lbl, `lbl-${idx}`))}
      {built.captionRun && renderLabelRun(built.captionRun, "caption")}
    </svg>
  );
};
