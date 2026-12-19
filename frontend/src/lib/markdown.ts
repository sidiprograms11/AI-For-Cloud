// Analyse d'un Markdown léger (réponses de Kora) en blocs typés.
// Aucun HTML n'est interprété : le rendu React n'affiche que du texte.

export type Inline =
  | { kind: 'text'; value: string }
  | { kind: 'strong'; children: Inline[] }
  | { kind: 'em'; children: Inline[] }
  | { kind: 'code'; value: string }
  | { kind: 'link'; href: string; children: Inline[] }

export type Align = 'left' | 'center' | 'right'

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; start: number; items: { text: string; depth: number }[] }
  | { kind: 'table'; head: string[]; align: Align[]; rows: string[][] }
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'rule' }

const FENCE = /^\s*(```+|~~~+)\s*([\w-]*)\s*$/
const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/
const BULLET = /^(\s*)[-*+•]\s+(.*)$/
const ORDERED = /^(\s*)(\d{1,3})[.)]\s+(.*)$/
const QUOTE = /^\s{0,3}>\s?(.*)$/
const TABLE_ROW = /^\s*\|.*\|\s*$/
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim())
}

function depthOf(indent: string): number {
  return Math.min(3, Math.floor(indent.replace(/\t/g, '    ').length / 2))
}

function isBlockStart(line: string, next: string | undefined): boolean {
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || BULLET.test(line) || ORDERED.test(line)
    || QUOTE.test(line) || (TABLE_ROW.test(line) && next !== undefined && TABLE_SEPARATOR.test(next))
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) { index += 1; continue }

    const fence = line.match(FENCE)
    if (fence) {
      const body: string[] = []
      index += 1
      while (index < lines.length && !lines[index].trim().startsWith(fence[1])) body.push(lines[index++])
      index += 1
      blocks.push({ kind: 'code', lang: fence[2].toLowerCase(), text: body.join('\n') })
      continue
    }

    const heading = line.match(HEADING)
    if (heading) {
      blocks.push({ kind: 'heading', level: Math.min(4, heading[1].length) as 1 | 2 | 3 | 4, text: heading[2] })
      index += 1
      continue
    }

    if (RULE.test(line)) { blocks.push({ kind: 'rule' }); index += 1; continue }

    if (TABLE_ROW.test(line) && index + 1 < lines.length && TABLE_SEPARATOR.test(lines[index + 1])) {
      const head = splitRow(line)
      const align = splitRow(lines[index + 1]).map((cell): Align =>
        cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left')
      const rows: string[][] = []
      index += 2
      while (index < lines.length && TABLE_ROW.test(lines[index])) {
        const cells = splitRow(lines[index++])
        rows.push(head.map((_, column) => cells[column] ?? ''))
      }
      blocks.push({ kind: 'table', head, align: head.map((_, column) => align[column] ?? 'left'), rows })
      continue
    }

    if (QUOTE.test(line)) {
      const body: string[] = []
      while (index < lines.length && QUOTE.test(lines[index])) body.push(lines[index++].match(QUOTE)![1])
      blocks.push({ kind: 'quote', text: body.join(' ').trim() })
      continue
    }

    const bullet = line.match(BULLET)
    const ordered = line.match(ORDERED)
    if (bullet || ordered) {
      const isOrdered = Boolean(ordered && !bullet)
      const items: { text: string; depth: number }[] = []
      const start = ordered && !bullet ? Number(ordered[2]) : 1
      while (index < lines.length) {
        const current = lines[index]
        const b = current.match(BULLET)
        const o = current.match(ORDERED)
        if (b || o) {
          const depth = depthOf((b ?? o)![1])
          if (depth === 0 && Boolean(o && !b) !== isOrdered) break
          items.push({ text: b ? b[2] : o![3], depth })
          index += 1
        } else if (current.trim() && /^\s{2,}/.test(current) && items.length) {
          items[items.length - 1].text += ` ${current.trim()}`
          index += 1
        } else break
      }
      blocks.push({ kind: 'list', ordered: isOrdered, start, items })
      continue
    }

    const body: string[] = [line.trim()]
    index += 1
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index], lines[index + 1])) {
      body.push(lines[index++].trim())
    }
    blocks.push({ kind: 'paragraph', text: body.join('\n') })
  }
  return blocks
}

function safeHref(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch { return null }
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  let buffer = ''
  const flush = () => { if (buffer) { out.push({ kind: 'text', value: buffer }); buffer = '' } }
  let index = 0
  while (index < text.length) {
    const rest = text.slice(index)
    if (rest.startsWith('\\') && rest.length > 1 && /[\\`*_[\]()#|>-]/.test(rest[1])) { buffer += rest[1]; index += 2; continue }
    if (rest[0] === '`') {
      const end = rest.indexOf('`', 1)
      if (end > 1) { flush(); out.push({ kind: 'code', value: rest.slice(1, end) }); index += end + 1; continue }
    }
    const strong = rest.match(/^(\*\*|__)(?=\S)([\s\S]+?)(?<=\S)\1/)
    if (strong) { flush(); out.push({ kind: 'strong', children: parseInline(strong[2]) }); index += strong[0].length; continue }
    const em = rest.match(/^(\*|_)(?=\S)([\s\S]+?)(?<=\S)\1(?![\w*])/)
    if (em && (em[1] === '*' || !/\w/.test(text[index - 1] ?? ''))) {
      flush(); out.push({ kind: 'em', children: parseInline(em[2]) }); index += em[0].length; continue
    }
    const link = rest.match(/^\[([^\]]+)\]\(([^)\s]+)\)/)
    if (link) {
      const href = safeHref(link[2])
      flush()
      out.push(href ? { kind: 'link', href, children: parseInline(link[1]) } : { kind: 'text', value: link[1] })
      index += link[0].length
      continue
    }
    buffer += rest[0]
    index += 1
  }
  flush()
  return out
}
