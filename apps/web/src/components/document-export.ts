import DOMPurify from 'dompurify'
import hljs from 'highlight.js'
import katexStyles from 'katex/dist/katex.min.css?inline'
import { Transformer } from 'markmap-plus'
import { markdownThemePalette, type MarkdownThemeKey } from './markdown-theme'
import { mermaidRenderId, renderMermaidSvg } from './mermaid-renderer'

export interface DocumentThemeTokens {
  isDark: boolean
  bg: string
  surface: string
  surfaceSoft: string
  border: string
  text: string
  muted: string
  accent: string
  link: string
  code: string
  codeBg: string
  quote: string
  keyword: string
  heading: string
}

export const DOCUMENT_THEME_TOKENS: Record<MarkdownThemeKey, DocumentThemeTokens> = {
  'github-light': { isDark: false, bg: '#ffffff', surface: '#ffffff', surfaceSoft: '#f6f8fa', border: '#d0d7de', text: markdownThemePalette['github-light'].foreground, muted: '#656d76', accent: '#0969da', link: markdownThemePalette['github-light'].link, code: markdownThemePalette['github-light'].code, codeBg: markdownThemePalette['github-light'].codeBackground, quote: markdownThemePalette['github-light'].quote, keyword: markdownThemePalette['github-light'].keyword, heading: markdownThemePalette['github-light'].heading },
  'solarized-light': { isDark: false, bg: '#fdf6e3', surface: '#fffdf5', surfaceSoft: '#eee8d5', border: '#d8cfb6', text: markdownThemePalette['solarized-light'].foreground, muted: '#839496', accent: '#268bd2', link: markdownThemePalette['solarized-light'].link, code: markdownThemePalette['solarized-light'].code, codeBg: markdownThemePalette['solarized-light'].codeBackground, quote: markdownThemePalette['solarized-light'].quote, keyword: markdownThemePalette['solarized-light'].keyword, heading: markdownThemePalette['solarized-light'].heading },
  'gruvbox-light': { isDark: false, bg: '#fbf1c7', surface: '#fff8df', surfaceSoft: '#f2e5bc', border: '#d5c4a1', text: markdownThemePalette['gruvbox-light'].foreground, muted: '#7c6f64', accent: '#b57614', link: markdownThemePalette['gruvbox-light'].link, code: markdownThemePalette['gruvbox-light'].code, codeBg: markdownThemePalette['gruvbox-light'].codeBackground, quote: markdownThemePalette['gruvbox-light'].quote, keyword: markdownThemePalette['gruvbox-light'].keyword, heading: markdownThemePalette['gruvbox-light'].heading },
  'catppuccin-latte': { isDark: false, bg: '#eff1f5', surface: '#f8f9fb', surfaceSoft: '#e6e9ef', border: '#ccd0da', text: markdownThemePalette['catppuccin-latte'].foreground, muted: '#6c6f85', accent: '#8839ef', link: markdownThemePalette['catppuccin-latte'].link, code: markdownThemePalette['catppuccin-latte'].code, codeBg: markdownThemePalette['catppuccin-latte'].codeBackground, quote: markdownThemePalette['catppuccin-latte'].quote, keyword: markdownThemePalette['catppuccin-latte'].keyword, heading: markdownThemePalette['catppuccin-latte'].heading },
  'everforest-light': { isDark: false, bg: '#fdf6e3', surface: '#f5f0df', surfaceSoft: '#e9dfc0', border: '#d3c6aa', text: markdownThemePalette['everforest-light'].foreground, muted: '#829181', accent: '#8da101', link: markdownThemePalette['everforest-light'].link, code: markdownThemePalette['everforest-light'].code, codeBg: markdownThemePalette['everforest-light'].codeBackground, quote: markdownThemePalette['everforest-light'].quote, keyword: markdownThemePalette['everforest-light'].keyword, heading: markdownThemePalette['everforest-light'].heading },
  'tokyonight-day': { isDark: false, bg: '#e1e2e7', surface: '#f7f7fb', surfaceSoft: '#d5d6db', border: '#c4c5cb', text: markdownThemePalette['tokyonight-day'].foreground, muted: '#6172a3', accent: '#2e7de9', link: markdownThemePalette['tokyonight-day'].link, code: markdownThemePalette['tokyonight-day'].code, codeBg: markdownThemePalette['tokyonight-day'].codeBackground, quote: markdownThemePalette['tokyonight-day'].quote, keyword: markdownThemePalette['tokyonight-day'].keyword, heading: markdownThemePalette['tokyonight-day'].heading },
  everforest: { isDark: true, bg: '#2d353b', surface: '#343f44', surfaceSoft: '#3d484d', border: '#4f585e', text: markdownThemePalette.everforest.foreground, muted: '#9da9a0', accent: '#a7c080', link: markdownThemePalette.everforest.link, code: markdownThemePalette.everforest.code, codeBg: markdownThemePalette.everforest.codeBackground, quote: markdownThemePalette.everforest.quote, keyword: markdownThemePalette.everforest.keyword, heading: markdownThemePalette.everforest.heading },
  'gruvbox-dark': { isDark: true, bg: '#282828', surface: '#32302f', surfaceSoft: '#3c3836', border: '#504945', text: markdownThemePalette['gruvbox-dark'].foreground, muted: '#a89984', accent: '#b8bb26', link: markdownThemePalette['gruvbox-dark'].link, code: markdownThemePalette['gruvbox-dark'].code, codeBg: markdownThemePalette['gruvbox-dark'].codeBackground, quote: markdownThemePalette['gruvbox-dark'].quote, keyword: markdownThemePalette['gruvbox-dark'].keyword, heading: markdownThemePalette['gruvbox-dark'].heading },
  tokyonight: { isDark: true, bg: '#1a1b26', surface: '#1f2335', surfaceSoft: '#24283b', border: '#3b4261', text: markdownThemePalette.tokyonight.foreground, muted: '#a9b1d6', accent: '#7aa2f7', link: markdownThemePalette.tokyonight.link, code: markdownThemePalette.tokyonight.code, codeBg: markdownThemePalette.tokyonight.codeBackground, quote: markdownThemePalette.tokyonight.quote, keyword: markdownThemePalette.tokyonight.keyword, heading: markdownThemePalette.tokyonight.heading },
  'catppuccin-mocha': { isDark: true, bg: '#1e1e2e', surface: '#181825', surfaceSoft: '#313244', border: '#45475a', text: markdownThemePalette['catppuccin-mocha'].foreground, muted: '#a6adc8', accent: '#cba6f7', link: markdownThemePalette['catppuccin-mocha'].link, code: markdownThemePalette['catppuccin-mocha'].code, codeBg: markdownThemePalette['catppuccin-mocha'].codeBackground, quote: markdownThemePalette['catppuccin-mocha'].quote, keyword: markdownThemePalette['catppuccin-mocha'].keyword, heading: markdownThemePalette['catppuccin-mocha'].heading },
  nord: { isDark: true, bg: '#2e3440', surface: '#3b4252', surfaceSoft: '#434c5e', border: '#4c566a', text: markdownThemePalette.nord.foreground, muted: '#a7b2c2', accent: '#88c0d0', link: markdownThemePalette.nord.link, code: markdownThemePalette.nord.code, codeBg: markdownThemePalette.nord.codeBackground, quote: markdownThemePalette.nord.quote, keyword: markdownThemePalette.nord.keyword, heading: markdownThemePalette.nord.heading },
  dracula: { isDark: true, bg: '#282a36', surface: '#343746', surfaceSoft: '#44475a', border: '#6272a4', text: markdownThemePalette.dracula.foreground, muted: '#bdc0cb', accent: '#bd93f9', link: markdownThemePalette.dracula.link, code: markdownThemePalette.dracula.code, codeBg: markdownThemePalette.dracula.codeBackground, quote: markdownThemePalette.dracula.quote, keyword: markdownThemePalette.dracula.keyword, heading: markdownThemePalette.dracula.heading },
}

export interface DocumentExportOptions {
  markdown: string
  title: string
  themeKey: MarkdownThemeKey
  fontFamily: string
  fontSize: number
  fontWeight: number
  forPrint?: boolean
  mermaidEnhancedTheme?: boolean
  mermaidVerticalTimeline?: boolean
  mermaidTimelineWidth?: number
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function stripFrontmatter(source: string): { body: string; title?: string } {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!match) return { body: source }
  const frontmatter = match[1]
  const titleMatch = frontmatter.match(/^title:\s*(.+)$/m)
  const rawTitle = titleMatch ? titleMatch[1].trim().replace(/^['"]|['"]$/g, '') : undefined
  return {
    body: source.slice(match[0].length),
    title: rawTitle || undefined,
  }
}

function highlightCode(source: string, lang?: string) {
  const normalized = (lang || '').trim().toLowerCase()
  if (normalized && hljs.getLanguage(normalized)) {
    return hljs.highlight(source, { language: normalized, ignoreIllegals: true }).value
  }
  return hljs.highlightAuto(source).value
}

function postProcessHtml(rawHtml: string): string {
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser()
    const doc = parser.parseFromString(`<body>${rawHtml}</body>`, 'text/html')

    doc.querySelectorAll('pre > code').forEach((codeEl) => {
      const pre = codeEl.parentElement
      if (!pre) return
      const classMatch = codeEl.className.match(/language-([\w-]+)/)
      const lang = classMatch?.[1]
      const raw = codeEl.textContent || ''
      try {
        codeEl.innerHTML = highlightCode(raw, lang)
        codeEl.classList.add('hljs')
      } catch {
        /* keep plain text on highlight failure */
      }
      if (lang) pre.setAttribute('data-lang', lang)
    })

    doc.querySelectorAll('li').forEach((li) => {
      const firstChild = li.firstChild
      const checkText = firstChild?.nodeType === 3
        ? firstChild
        : firstChild?.nodeType === 1 && firstChild.nodeName === 'P'
          ? firstChild.firstChild
          : null
      if (!checkText || checkText.nodeType !== 3) return
      const match = (checkText.nodeValue || '').match(/^\[([ xX])\]\s+/)
      if (!match) return
      const checked = match[1].toLowerCase() === 'x'
      checkText.nodeValue = (checkText.nodeValue || '').slice(match[0].length)
      li.classList.add('task-list-item')
      const checkbox = doc.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.disabled = true
      if (checked) checkbox.checked = true
      const host = checkText.parentNode
      host?.insertBefore(checkbox, checkText)
    })

    return doc.body.innerHTML
  }

  return rawHtml
    .replace(/<pre><code(?:\s+class="language-([\w-]+)")?>([\s\S]*?)<\/code><\/pre>/g, (_m, lang: string | undefined, content: string) => {
      const unescaped = content
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&')
      const highlighted = highlightCode(unescaped, lang)
      const langAttr = lang ? ` data-lang="${escapeHtml(lang)}"` : ''
      const classAttr = lang ? ` class="hljs language-${escapeHtml(lang)}"` : ' class="hljs"'
      return `<pre${langAttr}><code${classAttr}>${highlighted}</code></pre>`
    })
    .replace(/<li>(\s*(?:<p>)?)\[([ xX])\]\s+/g, (_m, prefix: string, state: string) => {
      const checkedAttr = state.toLowerCase() === 'x' ? ' checked' : ''
      return `<li class="task-list-item">${prefix}<input type="checkbox" disabled${checkedAttr} /> `
    })
}

function buildDocumentCss(tokens: DocumentThemeTokens, options: DocumentExportOptions, hasKatex: boolean) {
  const safeFontSize = Math.min(22, Math.max(12, Math.round(options.fontSize || 15)))
  const safeFontWeight = Math.min(700, Math.max(300, Math.round(options.fontWeight || 400)))
  const pageRule = options.forPrint
    ? '@page { size: A4; margin: 16mm 18mm; }'
    : '@page { size: A4; margin: 16mm 18mm; }'

  return `${hasKatex ? katexStyles : ''}
:root {
  color-scheme: ${tokens.isDark ? 'dark' : 'light'};
  --doc-bg: ${tokens.bg};
  --doc-surface: ${tokens.surface};
  --doc-surface-soft: ${tokens.surfaceSoft};
  --doc-border: ${tokens.border};
  --doc-text: ${tokens.text};
  --doc-muted: ${tokens.muted};
  --doc-accent: ${tokens.accent};
  --doc-link: ${tokens.link};
  --doc-code: ${tokens.code};
  --doc-code-bg: ${tokens.codeBg};
  --doc-quote: ${tokens.quote};
  --doc-keyword: ${tokens.keyword};
  --doc-heading: ${tokens.heading};
}
* { box-sizing: border-box; }
${pageRule}
html, body {
  margin: 0;
  padding: 0;
  background: var(--doc-bg);
  color: var(--doc-text);
  font-family: ${options.fontFamily};
  font-size: ${safeFontSize}px;
  font-weight: ${safeFontWeight};
  line-height: 1.72;
  -webkit-font-smoothing: antialiased;
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}
.doc-page {
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: 48px 36px 72px;
}
.doc-page > :first-child { margin-top: 0; }
.doc-page > :last-child { margin-bottom: 0; }
h1, h2, h3, h4, h5, h6 {
  margin: 1.55em 0 0.65em;
  color: var(--doc-heading);
  font-weight: 740;
  line-height: 1.28;
  letter-spacing: -0.02em;
  break-after: avoid;
  page-break-after: avoid;
}
h1 { font-size: 2em; margin-top: 0; padding-bottom: 0.35em; border-bottom: 1px solid var(--doc-border); }
h2 { font-size: 1.5em; padding-bottom: 0.25em; border-bottom: 1px solid color-mix(in srgb, var(--doc-border) 78%, transparent); }
h3 { font-size: 1.22em; }
h4 { font-size: 1.05em; }
p { margin: 0 0 1em; }
a { color: var(--doc-link); text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--doc-link) 45%, transparent); text-underline-offset: 3px; }
ul, ol { margin: 0 0 1em; padding-left: 1.65em; }
li { margin: 0.28em 0; }
li > p { margin-bottom: 0.35em; }
li.task-list-item { list-style: none; margin-left: -1.4em; display: flex; align-items: baseline; gap: 0.55em; }
li.task-list-item input[type='checkbox'] { width: 0.95em; height: 0.95em; margin: 0; accent-color: var(--doc-accent); flex: 0 0 auto; transform: translateY(0.12em); }
li:has(> svg) { list-style: none; margin-left: -1.35em; }
li > svg { display: inline-block; vertical-align: -0.15em; margin-right: 0.32em; fill: var(--doc-accent); }
blockquote {
  margin: 1.25em 0;
  padding: 0.7em 1.15em;
  border-left: 3.5px solid var(--doc-quote);
  border-radius: 0 8px 8px 0;
  background: color-mix(in srgb, var(--doc-quote) 8%, var(--doc-surface));
  color: color-mix(in srgb, var(--doc-text) 86%, var(--doc-muted));
  break-inside: avoid;
  page-break-inside: avoid;
}
blockquote > :first-child { margin-top: 0; }
blockquote > :last-child { margin-bottom: 0; }
code {
  padding: 0.14em 0.38em;
  border-radius: 5px;
  background: var(--doc-code-bg);
  color: var(--doc-code);
  font-family: "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.88em;
}
pre {
  position: relative;
  margin: 1.2em 0;
  padding: 15px 17px;
  overflow-x: auto;
  border: 1px solid var(--doc-border);
  border-radius: 10px;
  background: var(--doc-code-bg);
  color: var(--doc-text);
  font-size: 0.88em;
  line-height: 1.6;
  break-inside: avoid;
  page-break-inside: avoid;
}
pre code {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font-size: inherit;
}
.hljs-keyword, .hljs-selector-tag, .hljs-title.function_ { color: var(--doc-keyword); }
.hljs-string, .hljs-attr, .hljs-template-tag { color: var(--doc-quote); }
.hljs-number, .hljs-literal, .hljs-variable, .hljs-symbol { color: var(--doc-code); }
.hljs-comment { color: var(--doc-muted); font-style: italic; }
.hljs-title, .hljs-section, .hljs-type { color: var(--doc-heading); }
.hljs-link { color: var(--doc-link); }
table {
  width: 100%;
  margin: 1.25em 0;
  border-collapse: collapse;
  font-size: 0.94em;
  break-inside: avoid;
  page-break-inside: avoid;
}
th, td {
  padding: 8px 12px;
  border: 1px solid var(--doc-border);
  text-align: left;
  vertical-align: top;
}
th {
  background: var(--doc-surface-soft);
  color: var(--doc-text);
  font-weight: 680;
}
tr:nth-child(even) td {
  background: color-mix(in srgb, var(--doc-surface-soft) 42%, transparent);
}
hr {
  margin: 1.8em 0;
  border: 0;
  border-top: 1px solid var(--doc-border);
}
img {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 1.2em auto;
  border-radius: 8px;
}
mark {
  padding: 0 0.15em;
  border-radius: 3px;
  background: color-mix(in srgb, #f5ca55 45%, transparent);
  color: inherit;
}
.doc-mermaid {
  margin: 1.25em 0;
  padding: 14px;
  border: 1px solid var(--doc-border);
  border-radius: 10px;
  background: var(--doc-surface);
  text-align: center;
  break-inside: avoid;
  page-break-inside: avoid;
}
.doc-mermaid svg {
  max-width: 100%;
  height: auto;
}
.katex-display {
  overflow-x: auto;
  overflow-y: hidden;
  padding: 0.5em 0;
}
@media print {
  html, body {
    background: var(--doc-bg) !important;
  }
  .doc-page {
    max-width: none;
    padding: 0;
  }
  pre {
    white-space: pre-wrap;
    word-break: break-word;
  }
}
@media (max-width: 640px) {
  .doc-page {
    padding: 28px 20px 48px;
  }
}`
}

export async function renderDocumentHtml(options: DocumentExportOptions): Promise<string> {
  const tokens = DOCUMENT_THEME_TOKENS[options.themeKey]
  const { body, title: frontmatterTitle } = stripFrontmatter(options.markdown)
  const effectiveTitle = (frontmatterTitle || options.title || 'document').trim()

  const mermaidBlocks: string[] = []
  const bodyWithPlaceholders = body.replace(/```mermaid[ \t]*\r?\n([\s\S]*?)```/gi, (_match, diagramSource: string) => {
    const index = mermaidBlocks.length
    mermaidBlocks.push(diagramSource.trim())
    return `\n\n@@MERMAID_BLOCK_${index}@@\n\n`
  })

  const renderedMermaid = await Promise.all(
    mermaidBlocks.map(async (source, index) => {
      try {
        const svg = await renderMermaidSvg(
          source,
          mermaidRenderId(`doc-export:${index}:${source}`),
          tokens.isDark ? 'dark' : 'default',
          {
            enhancedTheme: options.mermaidEnhancedTheme ?? true,
            verticalTimeline: options.mermaidVerticalTimeline ?? true,
            themeKey: options.themeKey,
            backgroundColor: tokens.surface,
            fontFamily: options.fontFamily,
            fontSize: options.fontSize,
            fontWeight: options.fontWeight,
            timelineWidth: options.mermaidTimelineWidth,
          },
        )
        return `<figure class="doc-mermaid">${svg}</figure>`
      } catch {
        return `<pre data-lang="mermaid"><code class="hljs language-mermaid">${escapeHtml(source)}</code></pre>`
      }
    }),
  )

  const transformer = new Transformer()
  // Override markmap-plus's browser-only highlight hook so our hljs pass works in both browser and Node.
  transformer.md.set({ highlight: () => '' })
  const rawHtml = transformer.md.render(bodyWithPlaceholders).replace(/\sdata-lines="[^"]*"/g, '')
  const sanitizedHtml = typeof DOMPurify?.sanitize === 'function'
    ? DOMPurify.sanitize(rawHtml, {
      ADD_TAGS: ['input'],
      ADD_ATTR: ['type', 'checked', 'disabled', 'style', 'class', 'aria-hidden', 'target', 'rel'],
    })
    : rawHtml.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')

  let processedHtml = postProcessHtml(sanitizedHtml)
  renderedMermaid.forEach((markup, index) => {
    const marker = `@@MERMAID_BLOCK_${index}@@`
    processedHtml = processedHtml
      .replace(`<p>${marker}</p>`, markup)
      .replace(marker, markup)
  })

  const hasKatex = processedHtml.includes('class="katex')
  const css = buildDocumentCss(tokens, options, hasKatex)

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: blob: http: https:; font-src data: https:;" />
<title>${escapeHtml(effectiveTitle)}</title>
<style>${css}</style>
</head>
<body>
<article class="doc-page">${processedHtml}</article>
</body>
</html>`
}
