import React from 'react';
import { DiagramEdge } from '@/lib/types/diagram';
import { cardinalityShapes, type EdgeRoute, type PlacedLabel } from '@/lib/uml/edge-route';
import { messageKind } from '@/lib/uml/sequence';
import {
  EDGE_DASH,
  EDGE_DASHED_STROKE,
  EDGE_STROKE,
  EDGE_STROKE_WIDTH,
  FONT_FAMILY,
} from '@/lib/uml/theme';

interface EdgeProps {
  edge: DiagramEdge;
  /** Rute dari routeAll (render-svg.ts): garis dan label sama persis dengan gambar laporan. */
  route: EdgeRoute;
}

/** Tanpa kotak latar: teks tebal dengan garis tepi putih agar tetap terbaca di atas garis/bentuk. */
function LabelBox({ label }: { label: PlacedLabel }) {
  const firstY = -((label.lines.length - 1) * label.lineHeight) / 2;
  return (
    <g transform={`translate(${label.x}, ${label.y})`} style={{ pointerEvents: 'none' }}>
      <text
        x={0}
        y={0}
        textAnchor="middle"
        dominantBaseline="middle"
        stroke="white"
        strokeWidth={4}
        paintOrder="stroke"
        style={{
          fontSize: `${label.fontSize}px`,
          fontWeight: 700,
          fill: EDGE_STROKE,
          fontFamily: FONT_FAMILY,
          letterSpacing: 0,
        }}
      >
        {label.lines.map((line, index) => (
          <tspan key={index} x={0} dy={index === 0 ? firstY : label.lineHeight}>
            {line}
          </tspan>
        ))}
      </text>
    </g>
  );
}

/**
 * Garis edge. Rute dan posisi label dihitung routeAll (sama dengan render-svg.ts)
 * supaya tampilan editor = gambar di laporan. Marker panah didefinisikan sekali
 * di DiagramCanvas.
 */
const Edge: React.FC<EdgeProps> = ({ edge, route }) => {
  const dashed = Boolean(edge.dashed) || ['return', 'create'].includes(messageKind(edge)) || ['dependency', 'realization'].includes(edge.relation ?? '');
  return (
    <g className="edge-group">
      <path d={route.path} fill="none" stroke="transparent" strokeWidth="12" />
      <path
        d={route.path}
        fill="none"
        stroke={dashed ? EDGE_DASHED_STROKE : EDGE_STROKE}
        strokeWidth={EDGE_STROKE_WIDTH}
        strokeDasharray={dashed ? EDGE_DASH : 'none'}
        markerStart={route.startMarker ? `url(#${route.startMarker})` : undefined}
        markerEnd={route.endMarker === 'none' ? undefined : `url(#${route.endMarker === 'inheritance' ? 'inheritance' : route.marker === 'open' ? 'arrowhead-open' : dashed ? 'arrowhead-dashed' : 'arrowhead'})`}
      />
    </g>
  );
};

/** Label edge, dirender di atas node (urutan sama dengan render-svg.ts). */
export const EdgeLabel: React.FC<{ route: EdgeRoute }> = ({ route }) => {
  const { label, cardinalities } = route;
  return <g>
    {label && <LabelBox label={label} />}
    {cardinalities?.map((c, i) => c.kind === 'text'
      ? <text key={i} x={c.x} y={c.y} textAnchor="middle" fill={EDGE_STROKE} fontSize={20} fontFamily={FONT_FAMILY} stroke="white" strokeWidth={4} paintOrder="stroke">{c.text}</text>
      : <g key={i}>{cardinalityShapes(c).map((shape, j) => React.createElement(shape.tag, { ...shape.attrs, key: j }, shape.text))}</g>)}
  </g>;
};

export default Edge;
