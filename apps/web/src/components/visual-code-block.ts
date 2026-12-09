import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { Plugin, TextSelection } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet, type EditorView, type NodeView } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { downloadMermaidSvg, renderMermaidImage, type MermaidDiagram, type MermaidRenderOptions, type MermaidTheme } from './mermaid-renderer'

export interface VisualCodeBlockConfig {
  theme: MermaidTheme
  options: MermaidRenderOptions
  sourceLabel: string
  previewLabel: string
  fullscreenLabel: string
  downloadLabel: string
  copyLabel: string
  copiedLabel: string
  copyErrorLabel: string
  languageLabel: string
  languagePlaceholder: string
  invalidLanguageLabel: string
  pendingLabel: string
  errorLabel: string
  openFullscreen: (diagram: MermaidDiagram) => void
}

export const visualCodeSelection = $prose(() => new Plugin({
  props: {
    decorations(state) {
      const { $head } = state.selection
      if ($head.parent.type.name !== 'code_block') return null
      return DecorationSet.create(state.doc, [
        Decoration.node($head.before(), $head.after(), { class: 'visual-code-active' }),
      ])
    },
  },
}))

const iconPaths = {
  copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  error: '<path d="M12 5v9m0 4h.01"/>',
  source: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18"/>',
  preview: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  fullscreen: '<path d="M8 3H3v5m13-5h5v5M8 21H3v-5m13 5h5v-5"/>',
  download: '<path d="M12 3v12m0 0 4-4m-4 4-4-4M5 19h14"/>',
}

function makeIconButton(action: string) {
  const button = document.createElement('button')
  button.type = 'button'
  button.dataset.action = action
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('aria-hidden', 'true')
  button.append(icon)
  return {
    button,
    update(name: keyof typeof iconPaths, label: string) {
      icon.innerHTML = iconPaths[name]
      button.title = label
      button.setAttribute('aria-label', label)
    },
  }
}

function codeLanguage(node: ProseNode) {
  return String(node.attrs.language ?? '')
}

function isMermaid(node: ProseNode) {
  return codeLanguage(node).toLowerCase() === 'mermaid'
}

export function createVisualCodeBlock(
  node: ProseNode,
  view: EditorView,
  getPos: () => number | undefined,
  config: () => VisualCodeBlockConfig,
  refreshers: Set<() => void>,
  onLanguageChange: (doc: ProseNode) => void,
): NodeView {
  const mermaid = isMermaid(node)
  const dom = document.createElement('div')
  dom.className = mermaid ? 'visual-code-block visual-mermaid-block' : 'visual-code-block'
  const toolbar = document.createElement('div')
  toolbar.className = 'visual-code-toolbar'
  toolbar.contentEditable = 'false'

  const sourceArea = document.createElement('div')
  sourceArea.className = 'visual-code-source'
  const openFence = document.createElement('span')
  openFence.className = 'visual-code-fence visual-code-fence-open'
  openFence.contentEditable = 'false'
  const openingMarker = document.createElement('span')
  openingMarker.textContent = '```'
  openingMarker.setAttribute('aria-hidden', 'true')
  const languageInput = document.createElement('input')
  languageInput.className = 'visual-code-language'
  languageInput.type = 'text'
  languageInput.autocomplete = 'off'
  languageInput.autocapitalize = 'off'
  languageInput.spellcheck = false
  openFence.append(openingMarker, languageInput)
  const closeFence = document.createElement('span')
  closeFence.className = 'visual-code-fence visual-code-fence-close'
  closeFence.contentEditable = 'false'
  closeFence.setAttribute('aria-hidden', 'true')
  closeFence.textContent = '```'
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  pre.append(code)
  sourceArea.append(openFence, pre, closeFence)
  dom.append(sourceArea, toolbar)

  const copy = makeIconButton('copy')
  toolbar.append(copy.button)
  const announcement = document.createElement('span')
  announcement.className = 'visually-hidden'
  announcement.setAttribute('role', 'status')
  announcement.contentEditable = 'false'
  dom.append(announcement)
  const listeners = new AbortController()

  let currentNode = node
  let copyState: 'copy' | 'check' | 'error' = 'copy'
  let copyTimer = 0
  const updateCopy = () => {
    const { copyLabel, copiedLabel, copyErrorLabel } = config()
    copy.update(copyState, copyState === 'check' ? copiedLabel : copyState === 'error' ? copyErrorLabel : copyLabel)
  }
  const resetCopy = () => {
    window.clearTimeout(copyTimer)
    copyState = 'copy'
    announcement.textContent = ''
    updateCopy()
  }
  copy.button.addEventListener('mousedown', (event) => event.preventDefault(), { signal: listeners.signal })
  copy.button.addEventListener('click', async () => {
    resetCopy()
    try {
      await navigator.clipboard.writeText(currentNode.textContent)
      copyState = 'check'
    } catch {
      copyState = 'error'
    }
    if (listeners.signal.aborted) return
    updateCopy()
    announcement.textContent = copy.button.title
    copyTimer = window.setTimeout(resetCopy, 1500)
  }, { signal: listeners.signal })

  const syncLanguage = () => {
    const language = codeLanguage(currentNode)
    languageInput.value = language
    languageInput.setCustomValidity('')
    if (language) pre.dataset.language = language
    else pre.removeAttribute('data-language')
  }
  const isValidLanguage = (language: string) => !/[\s`]/u.test(language)
  const commitLanguage = () => {
    const language = languageInput.value.trim()
    if (!isValidLanguage(language) || language === codeLanguage(currentNode)) {
      syncLanguage()
      return
    }
    const position = getPos()
    if (position === undefined) return
    const block = view.state.doc.nodeAt(position)
    if (!block || block.type !== currentNode.type) return
    view.dispatch(view.state.tr.setNodeMarkup(position, undefined, { ...block.attrs, language }))
    onLanguageChange(view.state.doc)
  }
  languageInput.addEventListener('pointerdown', (event) => {
    if (event.button === 0) sourceArea.classList.add('is-editing-language')
  }, { signal: listeners.signal })
  languageInput.addEventListener('blur', () => {
    sourceArea.classList.remove('is-editing-language')
    commitLanguage()
  }, { signal: listeners.signal })
  languageInput.addEventListener('input', () => languageInput.setCustomValidity(''), { signal: listeners.signal })
  languageInput.addEventListener('keydown', (event) => {
    if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') syncLanguage()
    else if (!isValidLanguage(languageInput.value.trim())) {
      languageInput.setCustomValidity(config().invalidLanguageLabel)
      languageInput.reportValidity()
      return
    } else commitLanguage()
    view.focus()
  }, { signal: listeners.signal })
  const mermaidPreview = mermaid ? mountMermaidPreview(dom, toolbar, sourceArea, copy.button, {
    config,
    getSource: () => currentNode.textContent,
    focusSource() {
      const pos = getPos()
      if (pos !== undefined) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1)))
      view.focus()
    },
    signal: listeners.signal,
  }) : null
  const refresh = () => {
    updateCopy()
    const { languageLabel, languagePlaceholder } = config()
    languageInput.title = languageLabel
    languageInput.setAttribute('aria-label', languageLabel)
    languageInput.placeholder = languagePlaceholder
    mermaidPreview?.refresh()
  }
  syncLanguage()
  refresh()
  refreshers.add(refresh)

  return {
    dom,
    contentDOM: code,
    update(next) {
      if (next.type !== node.type || isMermaid(next) !== mermaid) return false
      const languageChanged = codeLanguage(next) !== codeLanguage(currentNode)
      const textChanged = next.textContent !== currentNode.textContent
      currentNode = next
      if (languageChanged) syncLanguage()
      if (textChanged) {
        resetCopy()
        mermaidPreview?.refresh()
      }
      return true
    },
    stopEvent: (event) => event.target instanceof Node && (toolbar.contains(event.target) || openFence.contains(event.target)),
    ignoreMutation: (mutation) => !code.contains(mutation.target),
    destroy() {
      refreshers.delete(refresh)
      listeners.abort()
      window.clearTimeout(copyTimer)
    },
  }
}

function mountMermaidPreview(
  dom: HTMLElement,
  toolbar: HTMLElement,
  sourceArea: HTMLElement,
  copy: HTMLButtonElement,
  { config, getSource, focusSource, signal }: {
    config: () => VisualCodeBlockConfig
    getSource: () => string
    focusSource: () => void
    signal: AbortSignal
  },
) {
  const image = document.createElement('img')
  image.alt = 'Mermaid'
  image.contentEditable = 'false'
  const status = document.createElement('small')
  status.className = 'visual-mermaid-status'
  status.setAttribute('role', 'status')
  status.contentEditable = 'false'
  dom.prepend(image, status)
  const toggle = makeIconButton('toggle-source')
  const fullscreen = makeIconButton('fullscreen')
  const download = makeIconButton('download')
  toolbar.prepend(toggle.button, fullscreen.button, download.button)

  let editing = !getSource().trim()
  let svg = ''
  let revision = 0
  const sync = () => {
    sourceArea.hidden = !editing
    image.hidden = editing || !svg
    status.hidden = !status.textContent
    copy.hidden = !editing
    dom.classList.toggle('visual-mermaid-preview', !editing)
    const labels = config()
    toggle.update(editing ? 'preview' : 'source', editing ? labels.previewLabel : labels.sourceLabel)
    toggle.button.setAttribute('aria-expanded', String(editing))
    fullscreen.update('fullscreen', labels.fullscreenLabel)
    download.update('download', labels.downloadLabel)
    fullscreen.button.hidden = download.button.hidden = editing
    fullscreen.button.disabled = download.button.disabled = !svg
  }
  const refresh = () => {
    const request = ++revision
    const source = getSource()
    const labels = config()
    svg = ''
    if (editing || !source.trim()) {
      editing = true
      sync()
      return
    }

    status.textContent = labels.pendingLabel
    sync()
    void renderMermaidImage(source, labels.theme, labels.options).then((result) => {
      if (signal.aborted || request !== revision) return
      if (result) {
        image.width = Math.ceil(result.w)
        image.height = Math.ceil(result.h)
        image.src = result.url
        svg = result.svg
        status.textContent = ''
      } else {
        editing = true
        status.textContent = config().errorLabel
      }
      sync()
    })
  }
  toggle.button.addEventListener('click', () => {
    status.textContent = ''
    editing = !editing
    refresh()
    if (editing) focusSource()
  }, { signal })
  fullscreen.button.addEventListener('click', () => {
    if (svg) config().openFullscreen({ source: getSource(), svg })
  }, { signal })
  download.button.addEventListener('click', () => {
    if (svg) void downloadMermaidSvg(svg)
  }, { signal })
  return { refresh }
}
