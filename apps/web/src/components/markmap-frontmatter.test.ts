import { describe, expect, it } from 'vitest'
import { Transformer } from 'markmap-plus'
import { initializeNodeTree } from 'markmap-view-plus'
import {
  buildDocumentRenderConfig,
  migrateMarkmapNodeStyle,
  patchMarkdownFrontmatterOption,
  patchMarkdownFrontmatterStyleBackground,
  resolveFrontmatterOptions,
} from './markmap-frontmatter'

const transformer = new Transformer()

describe('Markmap 1.x frontmatter alignment', () => {
  it('supports markmap: block with layout, theme (and card alias), foldLevel, and colorScheme', () => {
    const md = [
      '---',
      'markmap:',
      '  layout: org-chart',
      '  theme: card',
      '  foldLevel: 1',
      '  colorScheme: dark',
      '---',
      '# Root',
      '## A',
      '- A1',
    ].join('\n')

    const config = buildDocumentRenderConfig(md, transformer, (html) => html)
    expect(config.layout).toBe('org-chart')
    expect(config.theme).toBe('cards')
    expect(config.foldLevel).toBe(1)
    expect(config.jsonOptions.initialExpandLevel).toBe(2)
    expect(config.colorScheme).toBe('dark')
    expect(config.optionKeys).toEqual(expect.arrayContaining(['layout', 'theme', 'foldLevel', 'colorScheme']))
  })

  it('gives options: block precedence over markmap: block', () => {
    const resolved = resolveFrontmatterOptions({
      markmap: {
        layout: 'two-sided',
        theme: 'classic',
        foldLevel: 0,
        colorScheme: 'light',
        colorFreezeLevel: 2,
      },
      options: {
        layout: 'org-chart',
        theme: 'minimal',
        foldLevel: 2,
        colorScheme: 'auto',
      },
    })
    expect(resolved.layout).toBe('org-chart')
    expect(resolved.theme).toBe('minimal')
    expect(resolved.foldLevel).toBe(2)
    expect(resolved.jsonOptions.initialExpandLevel).toBe(3)
    expect(resolved.colorScheme).toBe('auto')
    expect(resolved.colorFreezeLevel).toBe(2)
  })

  it('safely falls back invalid layout values to tree while leaving omitted layout undefined', () => {
    const invalid = resolveFrontmatterOptions({ options: { layout: 'radial' } })
    expect(invalid.layout).toBe('tree')

    const empty = resolveFrontmatterOptions({ options: { layout: '' } })
    expect(empty.layout).toBe('tree')

    const omitted = resolveFrontmatterOptions({ options: { theme: 'minimal' } })
    expect(omitted.layout).toBeUndefined()
  })

  it('maps foldLevel 0 / 1 / 2 accurately against markmap-view-plus 1-based depth', () => {
    const mdForFold = (foldLevel: number) => [
      '---',
      'options:',
      `  foldLevel: ${foldLevel}`,
      '---',
      '# Root',
      '## Branch',
      '### Sub',
      '- Leaf',
    ].join('\n')

    const cfg0 = buildDocumentRenderConfig(mdForFold(0), transformer, (h) => h)
    const tree0 = initializeNodeTree(cfg0.root, {
      color: () => '#000',
      initialExpandLevel: cfg0.jsonOptions.initialExpandLevel ?? -1,
    })
    expect(tree0.payload?.fold).toBe(1)

    const cfg1 = buildDocumentRenderConfig(mdForFold(1), transformer, (h) => h)
    const tree1 = initializeNodeTree(cfg1.root, {
      color: () => '#000',
      initialExpandLevel: cfg1.jsonOptions.initialExpandLevel ?? -1,
    })
    expect(tree1.payload?.fold).toBeUndefined()
    expect(tree1.children[0].payload?.fold).toBe(1)

    const cfg2 = buildDocumentRenderConfig(mdForFold(2), transformer, (h) => h)
    const tree2 = initializeNodeTree(cfg2.root, {
      color: () => '#000',
      initialExpandLevel: cfg2.jsonOptions.initialExpandLevel ?? -1,
    })
    expect(tree2.payload?.fold).toBeUndefined()
    expect(tree2.children[0].payload?.fold).toBeUndefined()
    expect(tree2.children[0].children[0].payload?.fold).toBe(1)
  })

  it('preserves legacy fields and magic comments fold / foldAll', () => {
    const md = [
      '---',
      'markmap:',
      '  initialExpandLevel: 3',
      '  color: "#ff6600"',
      '  colorFreezeLevel: 2',
      '  fontFamily: "Inter Variable"',
      '  fontSize: 18',
      '  fontWeight: 500',
      '  showGrid: false',
      'style: |',
      '  #${id} { --markmap-text-color: #222; }',
      '---',
      '# Root',
      '## Folded <!-- markmap: fold -->',
      '- Hidden',
      '## FoldedAll <!-- markmap: foldAll -->',
      '- HiddenA',
      '  - HiddenB',
    ].join('\n')

    const config = buildDocumentRenderConfig(md, transformer, (html) => html)
    expect(config.jsonOptions.initialExpandLevel).toBe(3)
    expect(config.jsonOptions.color).toEqual(['#ff6600'])
    expect(config.colorFreezeLevel).toBe(2)
    expect(config.font.family).toBe('Inter Variable')
    expect(config.font.size).toBe('18px')
    expect(config.font.weight).toBe('500')
    expect(config.showGrid).toBe(false)
    expect(config.style).toContain('#markmap-preview')
    expect(config.root.children[0].payload?.fold).toBe(1)
    expect(config.root.children[1].payload?.fold).toBe(2)
  })

  it('migrates legacy boolean markmapEnhancedTheme to tri-state node style', () => {
    expect(migrateMarkmapNodeStyle({ markmapEnhancedTheme: true })).toBe('cards')
    expect(migrateMarkmapNodeStyle({ markmapEnhancedTheme: false })).toBe('classic')
    expect(migrateMarkmapNodeStyle({ markmapNodeStyle: 'minimal', markmapEnhancedTheme: true })).toBe('minimal')
    expect(migrateMarkmapNodeStyle({ markmapNodeStyle: 'card' })).toBe('cards')
    expect(migrateMarkmapNodeStyle({})).toBe('cards')
  })

  it('patches options: and markmap: blocks in-place while preserving comments, CRLF, and round-trip parsing', () => {
    const md = [
      '---',
      'title: Demo',
      'markmap:',
      '  # keep comment',
      '  layout: two-sided',
      '  nodeStyle: card',
      '  colorFreezeLevel: 2',
      '  font: "400 16px sans-serif"',
      '  initialExpandLevel: 2',
      '  showGrid: false',
      '---',
      '# Root',
      '## Child',
    ].join('\r\n')

    const p1 = patchMarkdownFrontmatterOption(md, 'layout', 'org-chart')
    expect(p1).toContain('# keep comment')
    expect(p1).toContain('\r\n')
    expect(p1).toContain('layout: org-chart')

    const p2 = patchMarkdownFrontmatterOption(p1, 'theme', 'minimal')
    expect(p2).not.toContain('nodeStyle:')
    expect(p2).toContain('theme: minimal')

    const p3 = patchMarkdownFrontmatterOption(p2, 'showGrid', true)
    const p4 = patchMarkdownFrontmatterOption(p3, 'colorFreezeLevel', 4)
    const p5 = patchMarkdownFrontmatterOption(p4, 'fontSize', 20)
    expect(p5).not.toContain('  font:')
    const p6 = patchMarkdownFrontmatterOption(p5, 'foldLevel', 1)
    expect(p6).not.toContain('initialExpandLevel:')
    const p7 = patchMarkdownFrontmatterOption(p6, 'colorScheme', 'dark')

    const parsed = buildDocumentRenderConfig(p7, transformer, (h) => h)
    expect(parsed.layout).toBe('org-chart')
    expect(parsed.theme).toBe('minimal')
    expect(parsed.showGrid).toBe(true)
    expect(parsed.colorFreezeLevel).toBe(4)
    expect(parsed.font.size).toBe('20px')
    expect(parsed.foldLevel).toBe(1)
    expect(parsed.jsonOptions.initialExpandLevel).toBe(2)
    expect(parsed.colorScheme).toBe('dark')
    expect(parsed.root.content).toBe('Root')
  })

  it('prefers editing options: block when present and handles inline empty blocks and missing frontmatter', () => {
    const withOptions = [
      '---',
      'markmap:',
      '  layout: tree',
      'options:',
      '  layout: two-sided',
      '---',
      '# Title',
    ].join('\n')
    const patched = patchMarkdownFrontmatterOption(withOptions, 'layout', 'org-chart')
    expect(patched).toContain('markmap:\n  layout: tree')
    expect(patched).toContain('options:\n  layout: org-chart')
    expect(buildDocumentRenderConfig(patched, transformer, (h) => h).layout).toBe('org-chart')

    const emptyBlock = '---\nmarkmap: {}\n---\n# Title'
    const expanded = patchMarkdownFrontmatterOption(emptyBlock, 'theme', 'cards')
    expect(buildDocumentRenderConfig(expanded, transformer, (h) => h).theme).toBe('cards')

    const noFm = '# Plain Doc\n- Item'
    const created = patchMarkdownFrontmatterOption(noFm, 'layout', 'org-chart')
    expect(buildDocumentRenderConfig(created, transformer, (h) => h).layout).toBe('org-chart')
  })

  it('patches background color inside frontmatter style rule', () => {
    const md = [
      '---',
      'style: |',
      '  #${id} {',
      '    background-color: #112233;',
      '  }',
      '---',
      '# Root',
    ].join('\n')
    const patched = patchMarkdownFrontmatterStyleBackground(md, '#ffeedd')
    expect(patched).toContain('background-color: #ffeedd;')
    expect(patched).not.toContain('#112233')
  })
})
