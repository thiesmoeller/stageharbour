import type { PointerEvent } from 'react';
import { layoutChairGrid } from '../../shared/audienceSeating.js';
import { PLACEHOLDER_KIND_LABELS, type Placeholder } from '../../shared/placeholders.js';
import type { PlanDisplayOptions } from '../../shared/planDisplay.js';
import { defaultPlanDisplay } from '../../shared/planDisplay.js';

const fill: Record<Placeholder['kind'], string> = {
  table: '#7d8f6c', chair: '#8fa07a', person: '#c4a574', speaker: '#6a7d92', box: '#a09070',
};

export function PlaceholderLayer({ placeholders, selectedId, preview, readOnly, groupedIds, overlappingIds, display = defaultPlanDisplay, onPointerDown }: {
  placeholders: Placeholder[]; selectedId?: string; preview?: Placeholder; readOnly: boolean; groupedIds: Set<string>;
  overlappingIds?: ReadonlySet<string>;
  display?: PlanDisplayOptions;
  onPointerDown: (event: PointerEvent<SVGGElement>, item: Placeholder) => void;
}) {
  return placeholders.map(saved => {
    const item = preview?.id === saved.id ? preview : saved;
    const chosen = selectedId === item.id || groupedIds.has(`placeholder:${item.id}`);
    const overlap = overlappingIds?.has(item.id);
    const w = item.width, d = item.depth;
    const chairGrid = item.kind === 'chair' ? layoutChairGrid(w, d) : undefined;
    const chairText = chairGrid && chairGrid.count > 1
      ? (chairGrid.rows > 1 ? `${chairGrid.cols}×${chairGrid.rows} Stühle (${chairGrid.count})` : `${chairGrid.cols} Stühle`)
      : PLACEHOLDER_KIND_LABELS[item.kind];
    return <g key={item.id} data-plan-item={item.id} data-print-layer={item.kind === 'chair' ? 'audience' : 'objects'} data-print-name={item.label} data-testid={`placeholder-${item.id}`} aria-label={item.label}
      className={[readOnly ? '' : 'draggable-wall', overlap ? 'plan-overlap' : ''].filter(Boolean).join(' ') || undefined}
      transform={`translate(${item.x} ${-item.y}) rotate(${-item.rotation})`} onPointerDown={event => onPointerDown(event, item)}>
      {chairGrid ? <>
        {chairGrid.count > 1 && <rect x={-w / 2} y={-d / 2} width={w} height={d}
          fill="transparent" stroke={chosen ? '#986122' : 'none'} strokeDasharray={chosen ? '6 4' : undefined}
          strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
        {chairGrid.chairs.map((seat, idx) => {
          const cw = chairGrid.chairWidth, cd = chairGrid.chairDepth;
          const sx = seat.x, sy = -seat.y;
          return <g key={idx}>
            <rect x={sx - cw / 2} y={sy - cd / 2} width={cw} height={cd * 0.55}
              fill={chosen ? fill.chair : `${fill.chair}cc`} stroke={chosen ? '#986122' : '#5a6e52'}
              strokeWidth="2" vectorEffect="non-scaling-stroke" />
            <rect x={sx - cw / 2} y={sy - cd / 2} width={cw} height={cd * 0.18}
              fill="#6f805f" stroke={chosen ? '#986122' : '#5a6e52'} strokeWidth="2" vectorEffect="non-scaling-stroke" />
            {item.seatedFigure && <g pointerEvents="none">
              <ellipse cx={sx} cy={sy - cd * 0.05} rx={cw * 0.22} ry={cd * 0.18} fill="#d9c6a1" stroke="#8a6a3a" strokeWidth="2" vectorEffect="non-scaling-stroke" />
              <circle cx={sx} cy={sy - cd * 0.28} r={Math.min(cw, cd) * 0.14} fill="#d9c6a1" stroke="#8a6a3a" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </g>}
          </g>;
        })}
      </> : <>
        <rect x={-w / 2} y={-d / 2} width={w} height={d}
          fill={chosen ? fill[item.kind] : `${fill[item.kind]}cc`} stroke={chosen ? '#986122' : '#5a6e52'}
          strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {item.kind === 'person' && <circle cy={-d / 4} r={Math.min(w, d) / 4}
          fill="#d9c6a1" stroke="#8a6a3a" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
      </>}
      {display.showObjectNames && <text y="-140" textAnchor="middle" fontSize="150" pointerEvents="none">{item.label}</text>}
      {display.showDimensions && <text data-print-layer="dimensions" y="200" textAnchor="middle" fontSize="130" pointerEvents="none">{item.width} × {item.depth} mm</text>}
      {display.showTexts && <text y="350" textAnchor="middle" fontSize="110" pointerEvents="none">{chairText}{item.seatedFigure ? ' · Sitzfigur' : ''}</text>}
    </g>;
  });
}
