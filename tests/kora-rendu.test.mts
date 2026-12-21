import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBlocks, parseInline } from '../frontend/src/lib/markdown.ts'
import { categorize, layoutArchitecture, parseArchitecture, MAX_NODES } from '../frontend/src/lib/architecture.ts'

test('le Markdown de Kora devient des blocs typés', () => {
  const blocks = parseBlocks('### **Cahier des charges**\n\n*   **Trafic :** 2 000 visiteurs\n*   Pic : 15 000\n\n| Critère | Besoin |\n|---|:---:|\n| Budget | 300 € |\n\n---\nTexte simple\nsur deux lignes')
  assert.deepEqual(blocks.map((block) => block.kind), ['heading', 'list', 'table', 'rule', 'paragraph'])
  const table = blocks[2]
  assert.ok(table.kind === 'table')
  assert.deepEqual(table.head, ['Critère', 'Besoin'])
  assert.deepEqual(table.align, ['left', 'center'])
  assert.deepEqual(table.rows, [['Budget', '300 €']])
})

test('les listes numérotées gardent leur numéro de départ', () => {
  const [list] = parseBlocks('3. Trois\n4. Quatre')
  assert.ok(list.kind === 'list' && list.ordered && list.start === 3 && list.items.length === 2)
})

test('le gras, l’italique et le code sont reconnus', () => {
  assert.deepEqual(parseInline('**Budget :** *environ* `300`'), [
    { kind: 'strong', children: [{ kind: 'text', value: 'Budget :' }] },
    { kind: 'text', value: ' ' },
    { kind: 'em', children: [{ kind: 'text', value: 'environ' }] },
    { kind: 'text', value: ' ' },
    { kind: 'code', value: '300' },
  ])
})

test('seuls les liens http et https sont actifs', () => {
  assert.deepEqual(parseInline('[ok](https://aws.amazon.com)')[0], { kind: 'link', href: 'https://aws.amazon.com/', children: [{ kind: 'text', value: 'ok' }] })
  assert.deepEqual(parseInline('[piège](javascript:alert(1))')[0], { kind: 'text', value: 'piège' })
})

test('le HTML reste du texte', () => {
  const [paragraph] = parseBlocks('<img src=x onerror=alert(1)>')
  assert.ok(paragraph.kind === 'paragraph')
  assert.deepEqual(parseInline(paragraph.text), [{ kind: 'text', value: '<img src=x onerror=alert(1)>' }])
})

test('un bloc de code garde son langage', () => {
  const [code] = parseBlocks('```architecture\nA -> B\n```')
  assert.deepEqual(code, { kind: 'code', lang: 'architecture', text: 'A -> B' })
})

const SAMPLE = `titre: Architecture proposée — Les Saveurs d'Antan
zone: Région Union européenne
Utilisateurs -> Réseau de diffusion (CDN) : HTTPS
Réseau de diffusion (CDN) -> Application web (service managé)
Application web -> Base de données (managée) : connexion privée
Application web -> Stockage des images
Supervision -> Application web`

test('le schéma est lu : titre, zone, composants, liens et libellés', () => {
  const architecture = parseArchitecture(SAMPLE)!
  assert.equal(architecture.title, "Architecture proposée — Les Saveurs d'Antan")
  assert.equal(architecture.zone, 'Région Union européenne')
  assert.deepEqual(architecture.nodes.map((node) => [node.title, node.detail, node.category]), [
    ['Utilisateurs', '', 'user'],
    ['Réseau de diffusion', 'CDN', 'network'],
    ['Application web', 'service managé', 'compute'],
    ['Base de données', 'managée', 'data'],
    ['Stockage des images', '', 'storage'],
    ['Supervision', '', 'ops'],
  ])
  assert.equal(architecture.edges.length, 5)
  assert.equal(architecture.edges[0].label, 'HTTPS')
  assert.equal(architecture.edges[2].label, 'connexion privée')
})

test('les chaînes et les flèches variées sont acceptées', () => {
  const architecture = parseArchitecture('A → B => C --> D')!
  assert.deepEqual(architecture.edges.map((edge) => `${edge.from}>${edge.to}`), ['a>b', 'b>c', 'c>d'])
})

test('un schéma trop pauvre est refusé, un schéma trop grand est borné', () => {
  assert.equal(parseArchitecture('Un seul composant'), null)
  const big = Array.from({ length: 30 }, (_, i) => `N${i} -> N${i + 1}`).join('\n')
  assert.equal(parseArchitecture(big)!.nodes.length, MAX_NODES)
})

test('les catégories ne confondent pas « clients » et « base de données clients »', () => {
  assert.equal(categorize('Clients'), 'user')
  assert.equal(categorize('Base de données clients'), 'data')
  assert.equal(categorize('Pare-feu applicatif (WAF)'), 'security')
  assert.equal(categorize('Salariés'), 'user')
})

test('la mise en page place les composants de haut en bas sans chevauchement', () => {
  const layout = layoutArchitecture(parseArchitecture(SAMPLE)!)
  const y = Object.fromEntries(layout.nodes.map((node) => [node.title, node.y]))
  assert.ok(y['Utilisateurs'] < y['Réseau de diffusion'])
  assert.ok(y['Réseau de diffusion'] < y['Application web'])
  assert.ok(y['Application web'] < y['Base de données'])
  assert.ok(y['Supervision'] < y['Application web'], 'un composant transverse se place avant sa cible')
  for (const a of layout.nodes) for (const b of layout.nodes) {
    if (a === b) continue
    const overlap = Math.abs(a.x - b.x) < 176 && Math.abs(a.y - b.y) < 66
    assert.ok(!overlap, `${a.title} chevauche ${b.title}`)
  }
  assert.ok(layout.zone && layout.zone.y > y['Utilisateurs'] + 66, 'les utilisateurs restent hors de la zone')
  for (const node of layout.nodes) assert.ok(node.y + 66 <= layout.height && node.x + 176 <= layout.width)
})

test('un cycle ne bloque pas la mise en page', () => {
  const layout = layoutArchitecture(parseArchitecture('A -> B\nB -> C\nC -> A')!)
  assert.equal(layout.nodes.length, 3)
  assert.ok(layout.edges.every((edge) => edge.path.startsWith('M')))
})
