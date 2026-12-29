/**
 * Shared SVG Binary Max-Heap tree renderer.
 * Draws exact parent/child edges from the real C++ heap array (index i -> 2i+1, 2i+2).
 */
export default function MaxHeapTree({
  nodes = [],
  compact = false,
  highlightIndices = [],
  emptyMessage = 'Heap is empty — insert a priority request to visualize the tree.',
}) {
  if (!nodes || nodes.length === 0) {
    return (
      <div className="border border-dashed border-slate-300 rounded-xl p-10 text-center text-sm text-[#5B6B7F] bg-[#F4F6F9]">
        {emptyMessage}
      </div>
    );
  }

  const visibleNodes = nodes.slice(0, 15);
  const maxDepth = Math.floor(Math.log2(visibleNodes.length));
  const levelHeight = compact ? 78 : 88;
  const svgHeight = Math.max(compact ? 175 : 210, (maxDepth + 1) * levelHeight + 48);
  const svgWidth = Math.max(compact ? 580 : 680, Math.pow(2, Math.max(2, maxDepth)) * (compact ? 128 : 148));

  const positions = visibleNodes.map((_, idx) => {
    const level = Math.floor(Math.log2(idx + 1));
    const levelStart = Math.pow(2, level) - 1;
    const posInLevel = idx - levelStart;
    const countInLevel = Math.pow(2, level);
    const x = ((posInLevel + 0.5) / countInLevel) * svgWidth;
    const y = 44 + level * levelHeight;
    return { x, y };
  });

  const priorityColors = (score) => {
    if (score >= 3) {
      return {
        fill: '#142B4A',
        stroke: '#F28C38',
        text: '#FFFFFF',
        sub: '#F8B982',
        badge: 'HIGH',
      };
    }
    if (score === 2) {
      return {
        fill: '#24476B',
        stroke: '#24476B',
        text: '#FFFFFF',
        sub: '#CBD5E1',
        badge: 'MED',
      };
    }
    return {
      fill: '#FFFFFF',
      stroke: '#CBD5E1',
      text: '#1A2433',
      sub: '#5B6B7F',
      badge: 'NORM',
    };
  };

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto border border-slate-200 rounded-xl bg-[#F8FAFC] p-3">
        <svg
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="w-full h-auto min-w-[540px]"
          role="img"
          aria-label="Binary Max-Heap tree diagram"
        >
          {/* Edges */}
          {visibleNodes.map((_, idx) => {
            if (idx === 0) return null;
            const parentIdx = Math.floor((idx - 1) / 2);
            const from = positions[parentIdx];
            const to = positions[idx];
            const edgeHighlighted =
              highlightIndices.includes(idx) && highlightIndices.includes(parentIdx);
            return (
              <line
                key={`edge-${idx}`}
                x1={from.x}
                y1={from.y + 20}
                x2={to.x}
                y2={to.y - 20}
                stroke={edgeHighlighted ? '#F28C38' : '#94A3B8'}
                strokeWidth={edgeHighlighted ? '2.5' : '1.75'}
              />
            );
          })}

          {/* Nodes */}
          {visibleNodes.map((node, idx) => {
            const { x, y } = positions[idx];
            const score = Number(node.priority_score ?? node.priority ?? 1);
            const palette = priorityColors(score);
            const isHighlighted = highlightIndices.includes(idx);
            const shortName = String(node.passenger_name || 'Passenger').split(' ')[0].slice(0, 11);
            const isRoot = idx === 0;
            const seqLabel = node.insertion_seq ? `FIFO #${node.insertion_seq}` : '';

            return (
              <g key={`${node.request_id || node.id || node.pnr || idx}-${idx}`} transform={`translate(${x}, ${y})`}>
                {isRoot && (
                  <text
                    x="0"
                    y="-31"
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight="700"
                    fill="#F28C38"
                    fontFamily="IBM Plex Mono, monospace"
                    letterSpacing="0.06em"
                  >
                    MAX ROOT [0]
                  </text>
                )}
                {isHighlighted && (
                  <rect
                    x="-59"
                    y="-29"
                    width="118"
                    height="60"
                    rx="14"
                    fill="none"
                    stroke="#F28C38"
                    strokeWidth="2"
                    strokeDasharray="4 3"
                  />
                )}
                <rect
                  x="-54"
                  y="-24"
                  width="108"
                  height="50"
                  rx="11"
                  fill={isHighlighted ? '#F28C38' : palette.fill}
                  stroke={isHighlighted ? '#142B4A' : isRoot ? '#F28C38' : palette.stroke}
                  strokeWidth={isHighlighted || isRoot ? '2.4' : '1.4'}
                />
                <text
                  x="0"
                  y="-6"
                  textAnchor="middle"
                  fontSize="11.5"
                  fontWeight="700"
                  fill={isHighlighted ? '#FFFFFF' : palette.text}
                  fontFamily="Plus Jakarta Sans, sans-serif"
                >
                  {shortName}
                </text>
                <text
                  x="0"
                  y="11"
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight="600"
                  fill={palette.sub}
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {palette.badge} · P{score} · [{idx}]
                </text>
                {seqLabel && (
                  <text
                    x="0"
                    y="22"
                    textAnchor="middle"
                    fontSize="7.5"
                    fill={palette.sub}
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {seqLabel}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Compact color key */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[#5B6B7F]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-[#142B4A] border border-[#F28C38]" /> High Priority (P3)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-[#24476B]" /> Medium Priority (P2)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-white border border-slate-300" /> Normal Priority (P1)
        </span>
        <span className="ml-auto font-mono text-[11px] text-[#5B6B7F]">
          Tie-breaker: FIFO insertion sequence
        </span>
      </div>
    </div>
  );
}
