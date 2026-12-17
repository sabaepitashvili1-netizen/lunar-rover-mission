import { useEffect, useMemo, useRef, useState } from 'react';
import type { Point } from '../lib/astar.ts';
import type { ForwardSensorScan, RoverPerception } from '../lib/roverSensing.ts';
import {
  computeCellMaxSlopes,
  computeHillshade,
  type TerrainData,
} from '../lib/terrain.ts';

import type { MissionWaypoint, PlannedMissionLeg } from '../types/mission.ts';

interface MissionMinimapProps {
  patchGrid: TerrainData;
  roverCell: { gx: number; gy: number };
  roverYawRad: number;
  goalCell: Point | null;
  trailCells: ReadonlyArray<Point>;
  agentPath: ReadonlyArray<Point>;
  waypoints?: ReadonlyArray<MissionWaypoint>;
  plannedLegs?: ReadonlyArray<PlannedMissionLeg>;
  activeLegIndex?: number;
  cautionDeg: number;
  forbiddenDeg: number;
  showSlopeOverlay: boolean;
  perception?: RoverPerception | null;
  sensorScan?: ForwardSensorScan | null;
  onPickGoalCell: (pt: Point) => void;
}

export function MissionMinimap({
  patchGrid,
  roverCell,
  roverYawRad,
  goalCell,
  trailCells,
  agentPath,
  waypoints,
  plannedLegs,
  activeLegIndex = 0,
  cautionDeg,
  forbiddenDeg,
  showSlopeOverlay,
  perception,
  sensorScan,
  onPickGoalCell,
}: MissionMinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [roverImg, setRoverImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (alive && img.naturalWidth > 0) setRoverImg(img);
    };
    img.onerror = () => {
      console.warn('MissionMinimap: failed to load /assets/rover.png, using fallback arrow.');
    };
    img.src = '/assets/rover.png';
    return () => {
      alive = false;
    };
  }, []);

  const terrainBitmap = useMemo(() => {
    const shade = computeHillshade(patchGrid, 315, 18);
    const slopes = computeCellMaxSlopes(patchGrid);
    const size = patchGrid.size;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const ctx = off.getContext('2d');
    if (ctx) {
      const imgData = ctx.createImageData(size, size);
      const d = imgData.data;
      for (let i = 0; i < size * size; i++) {
        const lum = shade[i];
        const s = slopes[i];
        let r = lum;
        let g = lum;
        let b = Math.min(255, Math.round(lum * 1.04));

        if (showSlopeOverlay) {
          if (s >= forbiddenDeg) {
            r = Math.round(r * 0.42 + 229 * 0.58);
            g = Math.round(g * 0.42 + 83 * 0.58);
            b = Math.round(b * 0.42 + 61 * 0.58);
          } else if (s >= cautionDeg) {
            r = Math.round(r * 0.58 + 242 * 0.42);
            g = Math.round(g * 0.58 + 165 * 0.42);
            b = Math.round(b * 0.58 + 65 * 0.42);
          }
        }
        const i4 = i * 4;
        d[i4] = r;
        d[i4 + 1] = g;
        d[i4 + 2] = b;
        d[i4 + 3] = 255;
      }
      ctx.putImageData(imgData, 0, 0);
    }
    return off;
  }, [patchGrid, cautionDeg, forbiddenDeg, showSlopeOverlay]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssSize = canvas.clientWidth || 144;
    const targetPx = Math.round(cssSize * dpr);
    if (canvas.width !== targetPx || canvas.height !== targetPx) {
      canvas.width = targetPx;
      canvas.height = targetPx;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssSize, cssSize);

    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(terrainBitmap, 0, 0, cssSize, cssSize);

    const scale = cssSize / patchGrid.size;

    // 1. 30 m radius real-data risk map overlay around rover
    if (perception?.riskMap30m) {
      const { grid9x9Risk } = perception.riskMap30m;
      const cellSpanPx = Math.max(2, (7.5 / patchGrid.cellMeters) * scale);
      for (let gy = 0; gy < 9; gy++) {
        for (let gx = 0; gx < 9; gx++) {
          const risk = grid9x9Risk[gy * 9 + gx];
          if (risk < 0.35) continue;
          const offCellsX = ((gx - 4) * 7.5) / patchGrid.cellMeters;
          const offCellsY = ((gy - 4) * 7.5) / patchGrid.cellMeters;
          const px = (roverCell.gx + offCellsX + 0.5) * scale;
          const py = (roverCell.gy + offCellsY + 0.5) * scale;
          ctx.fillStyle =
            risk >= 0.72
              ? 'rgba(229, 83, 61, 0.45)'
              : 'rgba(242, 165, 65, 0.32)';
          ctx.fillRect(px - cellSpanPx / 2, py - cellSpanPx / 2, cellSpanPx, cellSpanPx);
        }
      }
    }

    // 2. Planned Multi-Leg Colored Paths (or fallback single A* cyan path)
    if (plannedLegs && plannedLegs.length > 0) {
      const wpById = new Map((waypoints ?? []).map((w) => [w.id, w]));
      for (let li = 0; li < plannedLegs.length; li++) {
        const leg = plannedLegs[li];
        const isCurrent = li === activeLegIndex;
        if (leg.found && leg.path.length > 1) {
          ctx.save();
          ctx.strokeStyle = leg.colorHex;
          ctx.globalAlpha = isCurrent ? 1 : 0.72;
          ctx.lineWidth = isCurrent ? 2.6 : 1.7;
          ctx.beginPath();
          for (let i = 0; i < leg.path.length; i++) {
            const px = (leg.path[i].x + 0.5) * scale;
            const py = (leg.path[i].y + 0.5) * scale;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
          ctx.restore();
        } else if (!leg.found) {
          const fromWp = wpById.get(leg.fromId);
          const toWp = wpById.get(leg.toId);
          if (fromWp && toWp) {
            ctx.save();
            ctx.strokeStyle = '#E5533D';
            ctx.lineWidth = 2;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo((fromWp.cell.x + 0.5) * scale, (fromWp.cell.y + 0.5) * scale);
            ctx.lineTo((toWp.cell.x + 0.5) * scale, (toWp.cell.y + 0.5) * scale);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    } else if (agentPath.length > 1) {
      ctx.strokeStyle = '#5FD0C5';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < agentPath.length; i++) {
        const px = (agentPath[i].x + 0.5) * scale;
        const py = (agentPath[i].y + 0.5) * scale;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // 3. Driven Rover Trail (amber translucent)
    if (trailCells.length > 1) {
      ctx.strokeStyle = 'rgba(242, 165, 65, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < trailCells.length; i++) {
        const px = (trailCells[i].x + 0.5) * scale;
        const py = (trailCells[i].y + 0.5) * scale;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // 4. 15 m Forward Cone Detections (rocks, crater edges, steep slopes)
    if (sensorScan && sensorScan.detections.length > 0) {
      const half = (patchGrid.size - 1) / 2;
      for (let i = 0; i < sensorScan.detections.length; i++) {
        const det = sensorScan.detections[i];
        const dx = half + det.eastM / patchGrid.cellMeters;
        const dy = half - det.northM / patchGrid.cellMeters;
        const px = (dx + 0.5) * scale;
        const py = (dy + 0.5) * scale;
        ctx.fillStyle =
          det.kind === 'crater_edge'
            ? '#D946EF'
            : det.kind === 'rock'
              ? '#F2A541'
              : '#E5533D';
        ctx.beginPath();
        ctx.arc(px, py, det.severity === 'critical' ? 2.5 : 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Lettered Waypoint Markers (A..H) or fallback single goal pin
    if (waypoints && waypoints.length > 0) {
      ctx.save();
      ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < waypoints.length; i++) {
        const wp = waypoints[i];
        const wx = (wp.cell.x + 0.5) * scale;
        const wy = (wp.cell.y + 0.5) * scale;
        const incomingLeg = plannedLegs?.find((l) => l.toId === wp.id && !l.isReturnLeg);
        const fill = wp.isStart
          ? '#F2A541'
          : incomingLeg && !incomingLeg.found
            ? '#E5533D'
            : incomingLeg?.colorHex ?? '#5FD0C5';

        ctx.fillStyle = '#05070D';
        ctx.strokeStyle = fill;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(wx, wy, 6.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#E8EEF5';
        ctx.fillText(wp.letter, wx, wy + 0.5);
      }
      ctx.restore();
    } else if (goalCell) {
      const gx = (goalCell.x + 0.5) * scale;
      const gy = (goalCell.y + 0.5) * scale;
      ctx.fillStyle = '#5FD0C5';
      ctx.strokeStyle = '#05070D';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(gx, gy, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 6. Rover Marker
    const rx = (roverCell.gx + 0.5) * scale;
    const ry = (roverCell.gy + 0.5) * scale;
    ctx.save();
    ctx.translate(rx, ry);
    ctx.rotate(-roverYawRad);
    if (roverImg) {
      ctx.drawImage(roverImg, -9, -9, 18, 18);
    } else {
      ctx.fillStyle = '#F2A541';
      ctx.strokeStyle = '#05070D';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(5, 6);
      ctx.lineTo(0, 3);
      ctx.lineTo(-5, 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    ctx.restore();
  }, [
    terrainBitmap,
    patchGrid.size,
    patchGrid.cellMeters,
    roverCell,
    roverYawRad,
    goalCell,
    trailCells,
    agentPath,
    waypoints,
    plannedLegs,
    activeLegIndex,
    roverImg,
    perception,
    sensorScan,
  ]);

  const spanKm = ((patchGrid.size * patchGrid.cellMeters) / 1000).toFixed(1);

  return (
    <div className="bg-[#05070D]/90 border border-[#8C8A86]/35 p-1.5 select-none">
      <div className="flex items-center justify-between gap-2 pb-1 text-[10px] text-[#8C8A86]">
        <span className="text-[#E8EEF5] font-medium">მინი-რუკა</span>
        <span className="font-mono tabular-nums">{spanKm} კმ</span>
      </div>
      <canvas
        ref={canvasRef}
        title="დააჭირეთ საკონტროლო წერტილის დასამატებლად"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const nx = Math.max(
            0,
            Math.min(
              patchGrid.size - 1,
              Math.floor(((e.clientX - rect.left) / rect.width) * patchGrid.size)
            )
          );
          const ny = Math.max(
            0,
            Math.min(
              patchGrid.size - 1,
              Math.floor(((e.clientY - rect.top) / rect.height) * patchGrid.size)
            )
          );
          onPickGoalCell({ x: nx, y: ny });
        }}
        className="w-[116px] h-[116px] sm:w-[144px] sm:h-[144px] block border border-[#8C8A86]/25 cursor-crosshair"
      />
      <div className="pt-1 flex items-center justify-between gap-1 text-[9px] text-[#8C8A86]">
        <span>დააწექით წერტილისთვის</span>
        <span className="font-mono text-[#5FD0C5]">
          {waypoints && waypoints.length > 1 ? `A–${waypoints[waypoints.length - 1].letter}` : '● მიზანი'}
        </span>
      </div>
    </div>
  );
}
