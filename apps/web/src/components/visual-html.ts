import type { NodeView } from '@milkdown/kit/prose/view'
import type { MarkdownNode, Root } from '@milkdown/kit/transformer'
import { $markSchema, $nodeSchema, $remark } from '@milkdown/kit/utils'
import DOMPurify from 'dompurify'
import type { Handle as MarkdownHandler } from 'mdast-util-to-markdown'

const inlineTags = ['a', 'b', 'strong', 'i', 'em', 's', 'del', 'u', 'mark', 'kbd', 'sub', 'sup', 'small', 'span', 'abbr', 'samp', 'var', 'code']
const blockTags = ['address', 'article', 'aside', 'blockquote', 'center', 'div', 'figure', 'figcaption', 'footer', 'header', 'main', 'section', 'p', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'ul', 'ol', 'dl']
const layoutTags = ['article', 'aside', 'center', 'div', 'figure', 'section']
const safeStyles = ['color', 'background-color', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-align', 'vertical-align', 'white-space']
const htmlTag = /<!--[\s\S]*?-->|<\/?([a-z][\w-]*)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi
const wholeTag = /^<(\/?)([a-z][\w-]*)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>$/i
const detailsStart = /^(<details(?=[\s>])(?:[^<>"']|"[^"]*"|'[^']*')*>)\s*(<summary(?=[\s>])(?:[^<>"']|"[^"]*"|'[^']*')*>)([\s\S]*?)<\/summary\s*>/i
const flowContainers = new Set(['root', 'blockquote', 'listItem', 'visualDetails', 'visualHtmlLayout'])

function readOpeningTag(opening: string) {
  const template = document.createElement('template')
  template.innerHTML = opening
  return template.content.firstElementChild as HTMLElement | null
}

function restrictStyle(element: HTMLElement) {
  const styles = safeStyles.map((key) => [key, element.style.getPropertyValue(key)] as const)
  element.removeAttribute('style')
  for (const [key, value] of styles) {
    if (value) element.style.setProperty(key, value)
  }
}

function safeHtml(source: string) {
  const fragment = DOMPurify.sanitize(source, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      ...inlineTags, ...blockTags, 'a', 'br', 'hr', 'img', 'code', 'details', 'summary',
      'tbody', 'thead', 'tfoot', 'caption', 'tr', 'td', 'th', 'col', 'colgroup', 'li', 'dt', 'dd',
    ],
    ALLOWED_ATTR: ['style', 'align', 'title', 'href', 'src', 'alt', 'width', 'height', 'colspan', 'rowspan', 'start', 'open'],
    ALLOW_DATA_ATTR: false,
  })
  fragment.querySelectorAll<HTMLElement>('[style]').forEach(restrictStyle)
  return fragment
}

const htmlValue = (node: MarkdownNode) => node.type === 'html' ? String(node.value ?? '') : ''
type ReadMarkdown = (value: string) => MarkdownNode[]

function readHtmlGroup(nodes: MarkdownNode[], start: number, offset: number, name: string, readMarkdown: ReadMarkdown) {
  let depth = 1
  for (let index = start; index < nodes.length; index++) {
    const value = htmlValue(nodes[index])
    const from = index === start ? offset : 0
    for (const tag of value.slice(from).matchAll(htmlTag)) {
      if (tag[1]?.toLowerCase() !== name) continue
      depth += tag[0].startsWith('</') ? -1 : 1
      if (depth === 0) {
        const at = from + tag.index
        const body = index === start
          ? readMarkdown(value.slice(offset, at))
          : [...readMarkdown(htmlValue(nodes[start]).slice(offset)), ...nodes.slice(start + 1, index), ...readMarkdown(value.slice(0, at))]
        const after = value.slice(at + tag[0].length)
        if (after.trim()) nodes.splice(index + 1, 0, ...readMarkdown(after))
        return { index, closing: tag[0], body }
      }
    }
  }
}

function rewriteHtml(parent: MarkdownNode, readMarkdown: ReadMarkdown): MarkdownNode {
  if (!parent.children) return parent
  const nodes = [...parent.children]
  const flow = flowContainers.has(parent.type)
  const rewritten: MarkdownNode[] = []
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    const source = htmlValue(node)
    if (flow && source) {
      const start = source.match(detailsStart)
      const end = start && readHtmlGroup(nodes, i, start[0].length, 'details', readMarkdown)
      if (start && end) {
        const summary = readMarkdown('x ' + start[3].trim().replace(/\s*\r?\n\s*/g, ' '))[0]?.children || []
        if (summary[0]?.type === 'text') summary[0].value = String(summary[0].value).slice(2)
        rewritten.push(rewriteHtml({
          type: 'visualDetails',
          opening: start[1],
          children: [{ type: 'visualSummary', opening: start[2], children: summary }, ...end.body],
        }, readMarkdown))
        i = end.index
        continue
      }
      const layoutTag = source.trimEnd().match(wholeTag)
      const layoutName = layoutTag && !layoutTag[1] && layoutTag[2].toLowerCase()
      const layout = layoutName && layoutTags.includes(layoutName) && readHtmlGroup(nodes, i, source.length, layoutName, readMarkdown)
      if (layout) {
        rewritten.push(rewriteHtml({
          type: 'visualHtmlLayout', opening: source.trimEnd(), closing: layout.closing, children: layout.body,
        }, readMarkdown))
        i = layout.index
        continue
      }
      const tag = source.match(/^<([a-z][\w-]*)(?=[\s>])/i)?.[1]?.toLowerCase()
      const complete = tag && blockTags.includes(tag) && source.toLowerCase().trimEnd().endsWith(`</${tag}>`)
      if (complete || /^(?:<hr(?:\s+[^<>]*?)?\s*\/?\s*>|<img\s+[^<>]*>)\s*$/i.test(source)) {
        rewritten.push({ ...node, type: 'visualHtmlBlock' })
        continue
      }
    }

    const opening = !flow && source.match(wholeTag)
    const name = opening && !opening[1] && opening[2].toLowerCase()
    if (name === 'br' || name === 'img') {
      rewritten.push({ ...node, type: 'visualHtmlAtom' })
      continue
    }
    if (name && inlineTags.includes(name) && !source.includes('data-markmap-style')) {
      let depth = 1
      let end = i + 1
      for (; end < nodes.length; end++) {
        const tag = htmlValue(nodes[end]).match(wholeTag)
        if (tag?.[2]?.toLowerCase() !== name) continue
        depth += tag[1] ? -1 : 1
        if (!depth) break
      }
      if (!depth) {
        rewritten.push(rewriteHtml({
          type: 'visualHtmlInline',
          opening: source,
          closing: htmlValue(nodes[end]),
          children: nodes.slice(i + 1, end),
        }, readMarkdown))
        i = end
        continue
      }
    }
    rewritten.push((parent.type === 'visualDetails' || parent.type === 'visualHtmlLayout') && node.type === 'html'
      ? { type: 'paragraph', children: [node] }
      : rewriteHtml(node, readMarkdown))
  }
  return { ...parent, children: rewritten }
}

export const visualHtmlRemark = $remark('visualHtmlRemark', () => function () {
  const readMarkdown: ReadMarkdown = (source) => (this.parse(source) as MarkdownNode).children || []
  return (root) => rewriteHtml(root as MarkdownNode, readMarkdown) as typeof root
})

function disclosureAttrs(opening: string) {
  return {
    class: 'visual-html-details',
    'data-visual-html-opening': opening,
    open: readOpeningTag(opening)?.hasAttribute('open') ? '' : null,
  }
}

type DetailsNode = Parameters<NonNullable<NodeView['update']>>[0]

export function createVisualDetailsView(node: DetailsNode): NodeView {
  const dom = document.createElement('details')
  const opening = String(node.attrs.opening)
  dom.className = 'visual-html-details'
  dom.dataset.visualHtmlOpening = opening
  dom.open = disclosureAttrs(opening).open !== null
  return {
    dom,
    contentDOM: dom,
    ignoreMutation: (event) => event.type === 'attributes' && event.target === dom && event.attributeName === 'open',
  }
}

export const visualDetailsSchema = $nodeSchema('visual_html_details', () => ({
  group: 'block',
  content: 'visual_html_summary block*',
  defining: true,
  attrs: { opening: { default: '<details>' } },
  toDOM: (node) => ['details', disclosureAttrs(String(node.attrs.opening)), 0],
  parseDOM: [{ tag: 'details', getAttrs: (dom) => ({ opening: dom.dataset.visualHtmlOpening || (dom.hasAttribute('open') ? '<details open>' : '<details>') }) }],
  parseMarkdown: {
    match: ({ type }) => type === 'visualDetails',
    runner: (state, node, type) => { state.openNode(type, { opening: node.opening }).next(node.children).closeNode() },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'visual_html_details',
    runner: (state, node) => { state.openNode('visualDetails', undefined, { opening: node.attrs.opening }).next(node.content).closeNode() },
  },
}))

export const visualSummarySchema = $nodeSchema('visual_html_summary', () => ({
  content: 'inline*',
  attrs: { opening: { default: '<summary>' } },
  toDOM: (node) => ['summary', { 'data-visual-html-opening': node.attrs.opening }, 0],
  parseDOM: [{ tag: 'summary', getAttrs: (dom) => ({ opening: dom.dataset.visualHtmlOpening || '<summary>' }) }],
  parseMarkdown: {
    match: ({ type }) => type === 'visualSummary',
    runner: (state, node, type) => { state.openNode(type, { opening: node.opening }).next(node.children).closeNode() },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'visual_html_summary',
    runner: (state, node) => { state.openNode('visualSummary', undefined, { opening: node.attrs.opening }).next(node.content).closeNode() },
  },
}))

export const visualHtmlLayoutSchema = $nodeSchema('visual_html_layout', () => ({
  group: 'block',
  content: 'block*',
  attrs: { opening: { default: '<div>' }, closing: { default: '</div>' } },
  toDOM: (node) => {
    const tag = readOpeningTag(String(node.attrs.opening))
    if (!tag || !layoutTags.includes(tag.localName)) return ['div', 0]
    restrictStyle(tag)
    return [tag.localName, { class: 'visual-html-layout', style: tag.getAttribute('style'), align: tag.getAttribute('align') }, 0]
  },
  parseMarkdown: {
    match: ({ type }) => type === 'visualHtmlLayout',
    runner: (state, node, type) => { state.openNode(type, { opening: node.opening, closing: node.closing }).next(node.children).closeNode() },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'visual_html_layout',
    runner: (state, node) => { state.openNode('visualHtmlLayout', undefined, node.attrs).next(node.content).closeNode() },
  },
}))

export const visualHtmlInlineSchema = $markSchema('visual_html_inline', () => ({
  excludes: '',
  attrs: { opening: { default: '<span>' }, closing: { default: '</span>' } },
  toDOM: (mark) => {
    const tag = safeHtml(String(mark.attrs.opening)).firstElementChild
    if (!tag || !inlineTags.includes(tag.localName)) return ['span', 0]
    return [tag.localName, { style: tag.getAttribute('style'), title: tag.getAttribute('title'), href: tag.getAttribute('href') }, 0]
  },
  parseMarkdown: {
    match: ({ type }) => type === 'visualHtmlInline',
    runner: (state, node, markType) => {
      state.openMark(markType, { opening: node.opening, closing: node.closing }).next(node.children).closeMark(markType)
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === 'visual_html_inline',
    runner: (state, mark) => { state.withMark(mark, 'visualHtmlInline', undefined, { opening: mark.attrs.opening, closing: mark.attrs.closing }) },
  },
}))

export const visualHtmlAtomSchema = $nodeSchema('visual_html_atom', () => ({
  group: 'inline',
  inline: true,
  atom: true,
  attrs: { source: { default: '<br>' } },
  toDOM: (node) => {
    const element = safeHtml(String(node.attrs.source)).firstElementChild as HTMLElement | null
    if (element?.localName === 'img') element.classList.add('visual-html-inline-image')
    return element ?? ['span']
  },
  parseMarkdown: {
    match: ({ type }) => type === 'visualHtmlAtom',
    runner: (state, node, type) => { state.addNode(type, { source: node.value }) },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'visual_html_atom',
    runner: (state, node) => { state.addNode('html', undefined, node.attrs.source) },
  },
}))

export const visualHtmlBlockSchema = $nodeSchema('visual_html_block', () => ({
  group: 'block',
  atom: true,
  attrs: { source: { default: '' } },
  toDOM: (node) => {
    const container = document.createElement('div')
    container.className = 'visual-html-block'
    container.dataset.visualHtmlSource = String(node.attrs.source)
    container.append(safeHtml(container.dataset.visualHtmlSource))
    return container
  },
  parseDOM: [{ tag: 'div[data-visual-html-source]', getAttrs: (dom) => ({ source: dom.dataset.visualHtmlSource || '' }) }],
  parseMarkdown: {
    match: ({ type }) => type === 'visualHtmlBlock',
    runner: (state, node, type) => { state.addNode(type, { source: node.value }) },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'visual_html_block',
    runner: (state, node) => { state.addNode('html', undefined, node.attrs.source) },
  },
}))

const writeHtmlInline: MarkdownHandler = (node, _parent, state, info) => {
  const before = String(node.opening)
  const after = String(node.closing)
  return before + state.containerPhrasing(node, { ...info, before, after }) + after
}

function escapeText(value: unknown) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function summaryInline(node: MarkdownNode): string {
  const content = () => node.children?.map(summaryInline).join('') || ''
  switch (node.type) {
    case 'html': return String(node.value)
    case 'inlineCode': return `<code>${escapeText(node.value)}</code>`
    case 'strong': return `<strong>${content()}</strong>`
    case 'emphasis': return `<em>${content()}</em>`
    case 'delete': return `<del>${content()}</del>`
    case 'break': return '<br>'
    case 'link': return `<a href="${escapeText(node.url)}"${node.title ? ` title="${escapeText(node.title)}"` : ''}>${content()}</a>`
    case 'image': return `<img src="${escapeText(node.url)}" alt="${escapeText(node.alt)}"${node.title ? ` title="${escapeText(node.title)}"` : ''}>`
    case 'visualHtmlInline': return String(node.opening) + content() + String(node.closing)
    case 'visualStyledText': {
      const style = String(node.style || '')
      const css = style === 'underline' ? 'text-decoration:underline' : style.replace(/^highlight:/, 'background-color:')
      return `<span data-markmap-style="${escapeText(style)}" style="${escapeText(css)}">${content()}</span>`
    }
    default: return node.children ? content() : escapeText(node.value)
  }
}

const writeSummary: MarkdownHandler = (node) => String(node.opening) + (node.children || []).map(summaryInline).join('') + '</summary>'

const writeDetails: MarkdownHandler = (node, _parent, state, info) => {
  const [summary, ...body] = (node as MarkdownNode).children || []
  const title = summary ? writeSummary(summary, node, state, info) : '<summary></summary>'
  const content = body.length ? '\n\n' + state.containerFlow({ type: 'root', children: body as Root['children'] }, info) + '\n' : ''
  return String(node.opening) + '\n' + title + content + '\n</details>'
}

const writeLayout: MarkdownHandler = (node, _parent, state, info) => {
  const content = state.containerFlow({ type: 'root', children: (node.children || []) as Root['children'] }, info)
  return String(node.opening) + '\n\n' + content + '\n\n' + String(node.closing)
}

export const visualHtmlMarkdownHandlers = { visualDetails: writeDetails, visualSummary: writeSummary, visualHtmlInline: writeHtmlInline, visualHtmlLayout: writeLayout }
