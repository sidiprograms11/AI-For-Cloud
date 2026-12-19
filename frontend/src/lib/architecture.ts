// Schéma d'architecture décrit par Kora dans un bloc ```architecture.
// Syntaxe volontairement simple, tolérante aux variations du modèle :
//   titre: Architecture proposée
//   zone: Région Union européenne
//   Utilisateurs -> Réseau de diffusion (CDN) : HTTPS
//   Application web (PaaS managé) -> Base de données : connexion privée

export type Category = 'user' | 'network' | 'security' | 'compute' | 'data' | 'storage' | 'ops'

export type ArchNode = { id: string; title: string; detail: string; category: Category }
export type ArchEdge = { from: string; to: string; label: string }
export type Architecture = { title: string; zone: string; nodes: ArchNode[]; edges: ArchEdge[] }

export type PlacedNode = ArchNode & { x: number; y: number; layer: number; lines: string[] }
export type PlacedEdge = ArchEdge & { path: string; labelX: number; labelY: number }
export type Layout = {
  width: number; height: number; nodes: PlacedNode[]; edges: PlacedEdge[]
  zone: { x: number; y: number; width: number; height: number } | null
}

export const MAX_NODES = 16
export const MAX_EDGES = 30
export const NODE_WIDTH = 176
export const NODE_HEIGHT = 66
const LAYER_GAP = 58
const SIBLING_GAP = 22
const MARGIN = 18
const ZONE_PADDING = 16
const ZONE_LABEL = 24

const CATEGORY_RULES: [Category, RegExp][] = [
  ['user', /^(les\s+)?(utilisateurs?|clients?|visiteurs?|internautes?|navigateurs?|internet|mobiles?|employ[ée]s?|salari[ée]s?|public|partenaires?|administrateurs?|[ée]quipe)(?![a-zà-ÿ])/i],
  ['security', /s[ée]curit|waf|pare-?feu|firewall|identit|\biam\b|authentif|secrets?\b|chiffr|\bkms\b|vault|\bsso\b|ddos/i],
  ['ops', /supervis|monitor|journal|\blogs?\b|alert|observ|ci\/?cd|d[ée]ploiement|devops|budget|co[uû]t|facturation|audit/i],
  ['network', /cdn|dns|r[ée]seau|load|[ée]quilibr|r[ée]partiteur|passerelle|gateway|vpc|vnet|vpn|front ?door|cloudfront|route ?53|diffusion/i],
  ['storage', /stockage|objet|bucket|blob|s3\b|sauvegarde|backup|archive|fichier|m[ée]dia|image/i],
  ['data', /base|donn[ée]es|\bsql|bdd|database|cache|redis|mysql|postgres|nosql|entrep[oô]t|analytique|file d.attente|queue/i],
  ['compute', /app|serveur|server|conteneur|container|fonction|function|lambda|calcul|api|\bvm\b|machine|kubernetes|k8s|web|site|back-?end|front-?end/i],
]

export const CATEGORY_LABELS: Record<Category, string> = {
  user: 'Accès', network: 'Réseau', security: 'Sécurité', compute: 'Application',
  data: 'Données', storage: 'Stockage', ops: 'Exploitation',
}

export function categorize(text: string): Category {
  for (const [category, pattern] of CATEGORY_RULES) if (pattern.test(text)) return category
  return 'compute'
}

function cleanName(raw: string): string {
  return raw.replace(/^[\s\-*•\d.)]+/, '').replace(/[`*_[\]"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 70)
}

function splitNode(name: string): { title: string; detail: string } {
  const match = name.match(/^(.*?)\s*\(([^()]*)\)\s*$/)
  if (match && match[1].trim()) return { title: match[1].trim(), detail: match[2].trim() }
  return { title: name, detail: '' }
}

const keyOf = (title: string) => title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

export function parseArchitecture(source: string): Architecture | null {
  const nodes = new Map<string, ArchNode>()
  const edges: ArchEdge[] = []
  let title = ''
  let zone = ''
  const addNode = (raw: string): string | null => {
    const name = cleanName(raw)
    if (!name) return null
    const { title: nodeTitle, detail } = splitNode(name)
    const id = keyOf(nodeTitle)
    if (!id) return null
    const existing = nodes.get(id)
    if (existing) { if (!existing.detail && detail) existing.detail = detail; return id }
    if (nodes.size >= MAX_NODES) return null
    nodes.set(id, { id, title: nodeTitle, detail, category: categorize(name) })
    return id
  }

  for (const rawLine of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('%%') || line.startsWith('//')) continue
    const meta = line.match(/^(titre|title|zone|r[ée]gion)\s*:\s*(.+)$/i)
    if (meta) {
      if (/^tit/i.test(meta[1])) title = cleanName(meta[2])
      else zone = cleanName(meta[2])
      continue
    }
    const parts = line.split(/\s*(?:-+>|→|=>)\s*/)
    if (parts.length < 2) { addNode(line); continue }
    // Le libellé du lien suit le dernier « : » de la ligne.
    const last = parts[parts.length - 1]
    const colon = last.lastIndexOf(' : ') >= 0 ? last.lastIndexOf(' : ') : last.lastIndexOf(': ')
    let label = ''
    if (colon > 0) { label = cleanName(last.slice(colon + 2)).slice(0, 40); parts[parts.length - 1] = last.slice(0, colon) }
    const ids = parts.map(addNode)
    for (let i = 0; i < ids.length - 1; i += 1) {
      const from = ids[i]
      const to = ids[i + 1]
      if (!from || !to || from === to || edges.length >= MAX_EDGES) continue
      if (edges.some((edge) => edge.from === from && edge.to === to)) continue
      edges.push({ from, to, label: i === ids.length - 2 ? label : '' })
    }
  }
  if (nodes.size < 2) return null
  return { title, zone, nodes: [...nodes.values()], edges }
}

export function wrapText(text: string, width: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (candidate.length <= width || !current) current = candidate
    else { lines.push(current); current = word }
  }
  if (current) lines.push(current)
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines)
    kept[maxLines - 1] = `${kept[maxLines - 1].slice(0, width - 1).trimEnd()}…`
    return kept
  }
  return lines.map((line) => (line.length > width ? `${line.slice(0, width - 1)}…` : line))
}

export function layoutArchitecture(architecture: Architecture): Layout {
  const { nodes, edges } = architecture
  const index = new Map(nodes.map((node, position) => [node.id, position]))
  const layer = new Map(nodes.map((node) => [node.id, 0]))
  // Plus long chemin depuis les entrées ; borné pour tolérer les cycles.
  for (let pass = 0; pass < nodes.length; pass += 1) {
    let changed = false
    for (const edge of edges) {
      const next = Math.min(nodes.length - 1, layer.get(edge.from)! + 1)
      if (layer.get(edge.to)! < next && index.get(edge.to)! !== index.get(edge.from)!) { layer.set(edge.to, next); changed = true }
    }
    if (!changed) break
  }
  // Un composant transverse sans entrée (supervision, sécurité…) se place juste avant sa cible.
  for (const node of nodes) {
    if (edges.some((edge) => edge.to === node.id)) continue
    const targets = edges.filter((edge) => edge.from === node.id).map((edge) => layer.get(edge.to)!)
    if (targets.length && node.category !== 'user') layer.set(node.id, Math.max(0, Math.min(...targets) - 1))
  }
  const columns = new Map<number, ArchNode[]>()
  for (const node of nodes) {
    const column = layer.get(node.id)!
    columns.set(column, [...(columns.get(column) ?? []), node])
  }
  const columnIds = [...columns.keys()].sort((a, b) => a - b)
  const order = new Map<string, number>()
  for (const column of columnIds) {
    const members = columns.get(column)!
    const score = (node: ArchNode) => {
      const parents = edges.filter((edge) => edge.to === node.id && order.has(edge.from)).map((edge) => order.get(edge.from)!)
      return parents.length ? parents.reduce((a, b) => a + b, 0) / parents.length : index.get(node.id)!
    }
    members.sort((a, b) => score(a) - score(b) || index.get(a.id)! - index.get(b.id)!)
    members.forEach((node, position) => order.set(node.id, position))
  }

  // Disposition de haut en bas : chaque couche est une rangée, centrée horizontalement.
  const zoneNeeded = Boolean(architecture.zone) && nodes.some((node) => node.category === 'user') && nodes.some((node) => node.category !== 'user')
  const widest = Math.max(...columnIds.map((column) => columns.get(column)!.length))
  const innerWidth = widest * NODE_WIDTH + (widest - 1) * SIBLING_GAP
  const left = MARGIN + (architecture.zone ? ZONE_PADDING : 0)
  const placed: PlacedNode[] = []
  columnIds.forEach((column, position) => {
    const members = columns.get(column)!
    const rowWidth = members.length * NODE_WIDTH + (members.length - 1) * SIBLING_GAP
    const zoneTop = architecture.zone && (!zoneNeeded || position > 0) ? ZONE_LABEL + ZONE_PADDING : 0
    members.forEach((node, slot) => {
      placed.push({
        ...node, layer: position,
        x: left + (innerWidth - rowWidth) / 2 + slot * (NODE_WIDTH + SIBLING_GAP),
        y: MARGIN + position * (NODE_HEIGHT + LAYER_GAP) + zoneTop,
        lines: wrapText(node.title, 22, node.detail ? 1 : 2),
      })
    })
  })
  const byId = new Map(placed.map((node) => [node.id, node]))
  const width = left + innerWidth + MARGIN + (architecture.zone ? ZONE_PADDING : 0)
  let height = Math.max(...placed.map((node) => node.y + NODE_HEIGHT)) + MARGIN + (architecture.zone ? ZONE_PADDING : 0)

  const placedEdges: PlacedEdge[] = edges.map((edge) => {
    const a = byId.get(edge.from)!
    const b = byId.get(edge.to)!
    if (b.layer > a.layer) {
      const x1 = a.x + NODE_WIDTH / 2
      const y1 = a.y + NODE_HEIGHT
      const x2 = b.x + NODE_WIDTH / 2
      const y2 = b.y - 2
      const bend = Math.max(22, (y2 - y1) / 2)
      return { ...edge, path: `M${x1},${y1} C${x1},${y1 + bend} ${x2},${y2 - bend} ${x2},${y2}`, labelX: (x1 + x2) / 2, labelY: (y1 + y2) / 2 }
    }
    // Lien vers une couche précédente ou la même : contournement par la droite.
    const x1 = a.x + NODE_WIDTH
    const y1 = a.y + NODE_HEIGHT / 2
    const x2 = b.x + NODE_WIDTH + 2
    const y2 = b.y + NODE_HEIGHT / 2 + (a.id === b.id ? 0 : 8)
    const reach = Math.max(x1, x2) + 34
    return { ...edge, path: `M${x1},${y1} C${reach},${y1} ${reach},${y2} ${x2},${y2}`, labelX: reach - 8, labelY: (y1 + y2) / 2 }
  })

  let zone: Layout['zone'] = null
  if (architecture.zone) {
    const inside = zoneNeeded ? placed.filter((node) => node.category !== 'user') : placed
    const y = Math.min(...inside.map((node) => node.y)) - ZONE_PADDING - ZONE_LABEL
    const x = Math.min(...inside.map((node) => node.x)) - ZONE_PADDING
    const right = Math.max(...inside.map((node) => node.x + NODE_WIDTH)) + ZONE_PADDING
    const bottom = Math.max(...inside.map((node) => node.y + NODE_HEIGHT)) + ZONE_PADDING
    zone = { x: Math.min(x, MARGIN), y, width: Math.max(right, width - MARGIN) - Math.min(x, MARGIN), height: bottom - y }
  }
  const widthWithDetours = Math.max(width, ...placedEdges.map((edge) => edge.labelX + 70))
  height += 4
  return { width: widthWithDetours, height, nodes: placed, edges: placedEdges, zone }
}
