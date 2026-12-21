import { Fragment, type ReactNode } from 'react'
import { parseArchitecture } from '../lib/architecture'
import { parseBlocks, parseInline, type Block, type Inline } from '../lib/markdown'
import { ArchitectureDiagram } from './ArchitectureDiagram'

function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.kind) {
      case 'text': return <Fragment key={index}>{node.value}</Fragment>
      case 'strong': return <strong key={index}>{renderInline(node.children)}</strong>
      case 'em': return <em key={index}>{renderInline(node.children)}</em>
      case 'code': return <code key={index}>{node.value}</code>
      case 'link': return <a key={index} href={node.href} target="_blank" rel="noreferrer noopener">{renderInline(node.children)}</a>
    }
  })
}

const inline = (text: string) => renderInline(parseInline(text))

function renderList(block: Extract<Block, { kind: 'list' }>, key: number) {
  const Tag = block.ordered ? 'ol' : 'ul'
  return <Tag key={key} start={block.ordered && block.start !== 1 ? block.start : undefined}>
    {block.items.map((item, index) => <li key={index} className={item.depth ? `depth-${item.depth}` : undefined}>{inline(item.text)}</li>)}
  </Tag>
}

function renderBlock(block: Block, key: number): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const Tag = (`h${Math.min(4, block.level + 1)}`) as 'h2' | 'h3' | 'h4'
      return <Tag key={key}>{inline(block.text)}</Tag>
    }
    case 'paragraph':
      return <p key={key}>{block.text.split('\n').map((line, index) => <Fragment key={index}>{index > 0 && <br />}{inline(line)}</Fragment>)}</p>
    case 'list': return renderList(block, key)
    case 'quote': return <blockquote key={key}>{inline(block.text)}</blockquote>
    case 'rule': return <hr key={key} />
    case 'table':
      return <div className="rich-table" key={key}><table>
        <thead><tr>{block.head.map((cell, index) => <th key={index} style={{ textAlign: block.align[index] }}>{inline(cell)}</th>)}</tr></thead>
        <tbody>{block.rows.map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c} style={{ textAlign: block.align[c] }}>{inline(cell)}</td>)}</tr>)}</tbody>
      </table></div>
    case 'code': {
      if (['architecture', 'archi', 'schema', 'schéma', 'diagramme'].includes(block.lang)) {
        const architecture = parseArchitecture(block.text)
        if (architecture) return <ArchitectureDiagram key={key} architecture={architecture} />
      }
      return <pre key={key}><code>{block.text}</code></pre>
    }
  }
}

export function isProposal(text: string): boolean {
  return /```\s*(architecture|archi|sch[ée]ma|diagramme)/i.test(text) || /^#{1,3}\s.*proposition/im.test(text)
}

export function RichMessage({ text }: { text: string }) {
  return <div className="rich-message">{parseBlocks(text).map(renderBlock)}</div>
}
