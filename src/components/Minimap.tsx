import { useMemo } from 'react';
import { buildMinimapProjection, getTrackData } from '../game/track';
import type { HudCarDot } from '../game/engine';

interface MinimapProps {
  dots: HudCarDot[];
}

export function Minimap({ dots }: MinimapProps) {
  const mapData = useMemo(() => {
    const track = getTrackData();
    return buildMinimapProjection(track, 136, 15);
  }, []);

  return (
    <div
      className="hud-surface rounded-xl p-2 select-none"
      aria-label="Track minimap"
    >
      <svg
        width={mapData.size}
        height={mapData.size}
        viewBox={`0 0 ${mapData.size} ${mapData.size}`}
        className="block"
      >
        <path
          d={mapData.svgPath}
          fill="none"
          stroke="rgba(15, 23, 42, 0.9)"
          strokeWidth={10}
          strokeLinejoin="round"
        />
        <path
          d={mapData.svgPath}
          fill="none"
          stroke="rgba(226, 232, 240, 0.55)"
          strokeWidth={5.5}
          strokeLinejoin="round"
        />
        <circle
          cx={mapData.startPoint.x}
          cy={mapData.startPoint.y}
          r={3.5}
          fill="#f8fafc"
          stroke="#0f172a"
          strokeWidth={1.2}
        />
        {dots
          .filter((d) => !d.isPlayer)
          .map((d) => {
            const p = mapData.project(d.x, d.z);
            return (
              <circle
                key={d.id}
                cx={p.x}
                cy={p.y}
                r={3.8}
                fill={d.color}
                stroke="#0f172a"
                strokeWidth={1.2}
              />
            );
          })}
        {dots
          .filter((d) => d.isPlayer)
          .map((d) => {
            const p = mapData.project(d.x, d.z);
            return (
              <circle
                key={d.id}
                cx={p.x}
                cy={p.y}
                r={5.2}
                fill={d.color}
                stroke="#ffffff"
                strokeWidth={2}
              />
            );
          })}
      </svg>
    </div>
  );
}
