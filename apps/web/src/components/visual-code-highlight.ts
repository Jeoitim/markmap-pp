import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { Plugin } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import hljs from 'highlight.js/lib/common'

interface CodeToken {
  start: number
  end: number
  className: string
}

const tokenCache = new WeakMap<ProseNode, CodeToken[]>()

function highlightBlock(block: ProseNode): CodeToken[] {
  const cached = tokenCache.get(block)
  if (cached) return cached
  const tokens: CodeToken[] = []
  tokenCache.set(block, tokens)

  const language = String(block.attrs.language || '').toLowerCase()
  const source = block.textContent
  if (!language || !hljs.getLanguage(language) || !source || source.length > 30_000) return tokens
  const template = document.createElement('template')
  template.innerHTML = hljs.highlight(source, { language, ignoreIllegals: true }).value
  let offset = 0
  const walk = (node: Node, className: string) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const end = offset + (node.textContent?.length || 0)
      if (className && end > offset) tokens.push({ start: offset, end, className })
      offset = end
      return
    }
    const inherited = node instanceof HTMLElement && node.className ? (className + ' ' + node.className).trim() : className
    node.childNodes.forEach((child) => walk(child, inherited))
  }
  walk(template.content, '')
  return tokens
}

function codeDecorations(doc: ProseNode) {
  const decorations: Decoration[] = []
  doc.descendants((node, position) => {
    if (node.type.name !== 'code_block') return
    for (const { start, end, className } of highlightBlock(node)) {
      decorations.push(Decoration.inline(position + 1 + start, position + 1 + end, { class: className }))
    }
    return false
  })
  return DecorationSet.create(doc, decorations)
}

export const visualCodeHighlight = $prose(() => new Plugin<DecorationSet>({
  state: {
    init: (_, state) => codeDecorations(state.doc),
    apply: (transaction, current) => transaction.docChanged ? codeDecorations(transaction.doc) : current,
  },
  props: {
    decorations(state) { return this.getState(state) },
  },
}))
