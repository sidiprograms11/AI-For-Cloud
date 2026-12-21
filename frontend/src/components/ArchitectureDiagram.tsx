import { useId } from 'react'
import { CATEGORY_LABELS, NODE_HEIGHT, NODE_WIDTH, layoutArchitecture, wrapText, type Architecture, type Category } from '../lib/architecture'

const COLORS: Record<Category, { fill: string; accent: string; text: string }> = {
  user: { fill: '#f3f5f9', accent: '#64748b', text: '#334155' },
  network: { fill: '#eef4ff', accent: '#2f5fd0', text: '#1e3a8a' },
  security: { fill: '#fdf0f1', accent: '#c2414f', text: '#7f1d2d' },
  compute: { fill: '#ecf8f3', accent: '#1f8a63', text: '#14532d' },
  data: { fill: '#f4effe', accent: '#7046c8', text: '#3b1d80' },
  storage: { fill: '#fff6e8', accent: '#c2780f', text: '#78350f' },
  ops: { fill: '#eef7fa', accent: '#2a7f9a', text: '#164e63' },
}

export function ArchitectureDiagram({ architecture }: { architecture: Architecture }) {
  const layout = layoutArchitecture(architecture)
  const marker = `arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const used = [...new Set(layout.nodes.map((node) => node.category))]
  const description = `${architecture.title || 'Schéma d’architecture'} : ${layout.edges
    .map((edge) => `${layout.nodes.find((n) => n.id === edge.from)?.title} vers ${layout.nodes.find((n) => n.id === edge.to)?.title}`)
    .join(', ')}`
  return (
    <figure className="arch-figure">
      <figcaption>
        <span className="arch-kicker">Schéma d’architecture</span>
        <strong>{architecture.title || 'Architecture proposée'}</strong>
      </figcaption>
      <div className="arch-scroll">
        <svg viewBox={`0 0 ${layout.width} ${layout.height}`} width={layout.width} role="img" aria-label={description} style={{ minWidth: Math.min(layout.width, 620) }}>
          <defs>
            <marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#7b8aa3" />
            </marker>
          </defs>
          {layout.zone && <g>
            <rect x={layout.zone.x} y={layout.zone.y} width={layout.zone.width} height={layout.zone.height} rx={14} fill="#f8faff" stroke="#9fb3dc" strokeDasharray="6 5" />
            <text x={layout.zone.x + 14} y={layout.zone.y + 17} className="arch-zone-label">{architecture.zone}</text>
          </g>}
          {layout.edges.map((edge, index) => <path key={`e${index}`} d={edge.path} fill="none" stroke="#8a97ad" strokeWidth={1.6} markerEnd={`url(#${marker})`} />)}
          {layout.edges.filter((edge) => edge.label).map((edge, index) => {
            const width = Math.min(150, edge.label.length * 6.1 + 12)
            return <g key={`l${index}`}>
              <rect x={edge.labelX - width / 2} y={edge.labelY - 9} width={width} height={17} rx={8} fill="#fff" stroke="#e1e7f0" />
              <text x={edge.labelX} y={edge.labelY + 3.5} textAnchor="middle" className="arch-edge-label">{edge.label.length > 24 ? `${edge.label.slice(0, 23)}…` : edge.label}</text>
            </g>
          })}
          {layout.nodes.map((node) => {
            const color = COLORS[node.category]
            const detail = node.detail ? wrapText(node.detail, 26, 1)[0] : ''
            const lineHeight = 15
            const blockHeight = node.lines.length * lineHeight + (detail ? 14 : 0)
            const firstLine = node.y + 22 + (NODE_HEIGHT - 22 - blockHeight) / 2 + 11
            return <g key={node.id}>
              <rect x={node.x} y={node.y} width={NODE_WIDTH} height={NODE_HEIGHT} rx={11} fill={color.fill} stroke={color.accent} strokeOpacity={0.35} />
              <rect x={node.x} y={node.y + 10} width={3.5} height={NODE_HEIGHT - 20} rx={2} fill={color.accent} />
              <text x={node.x + 14} y={node.y + 16} className="arch-node-kicker" fill={color.accent}>{CATEGORY_LABELS[node.category].toUpperCase()}</text>
              {node.lines.map((line, index) => <text key={index} x={node.x + 14} y={firstLine + index * lineHeight} className="arch-node-title" fill={color.text}>{line}</text>)}
              {detail && <text x={node.x + 14} y={firstLine + node.lines.length * lineHeight - 1} className="arch-node-detail">{detail}</text>}
            </g>
          })}
        </svg>
      </div>
      <ul className="arch-legend" aria-label="Légende">
        {used.map((category) => <li key={category}><i style={{ background: COLORS[category].accent }} />{CATEGORY_LABELS[category]}</li>)}
      </ul>
    </figure>
  )
}
