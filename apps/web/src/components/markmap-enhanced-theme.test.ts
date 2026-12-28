import { describe, expect, it } from 'vitest'
import type { INode } from 'markmap-common'
import { createNodeStyleOptions } from './markmap-enhanced-theme'
import { migrateMarkmapNodeStyle } from './markmap-frontmatter'

function mockNode(depth: number, hasChildren: boolean): INode {
  return {
    content: `node-${depth}`,
    children: hasChildren ? [{ content: 'child', children: [], state: { id: 2, depth: depth + 1, key: '2', path: '1.2', rect: { x: 0, y: 0, width: 0, height: 0 }, size: [0, 0] } }] : [],
    state: { id: 1, depth, key: '1', path: '1', rect: { x: 0, y: 0, width: 0, height: 0 }, size: [0, 0] },
  }
}

describe('node style presets', () => {
  const branchColor = () => '#3b82f6'

  it('builds classic style with transparent cards and native defaults', () => {
    const opts = createNodeStyleOptions({
      nodeStyle: 'classic',
      themeKey: 'github-light',
      backgroundColor: '#ffffff',
      textColor: '#1f2328',
      branchColor,
    })
    expect(opts.nodeStyle).toBe('classic')
    expect(opts.nodeFill?.(mockNode(1, true))).toBe('transparent')
    expect(opts.nodeBorderWidth?.(mockNode(1, true))).toBe(0)
    expect(opts.nodeRadius?.(mockNode(1, true))).toBe(0)
  })

  it('builds cards style with clear hierarchy across root, branch, and deep leaf in light & dark themes', () => {
    for (const [themeKey, bg, text] of [
      ['catppuccin-latte', '#eff1f5', '#4c4f69'],
      ['catppuccin-mocha', '#1e1e2e', '#cdd6f4'],
    ] as const) {
      const opts = createNodeStyleOptions({
        nodeStyle: 'cards',
        themeKey,
        backgroundColor: bg,
        textColor: text,
        branchColor,
      })
      const root = mockNode(1, true)
      const level1 = mockNode(2, true)
      const level2Branch = mockNode(3, true)
      const deepLeaf = mockNode(4, false)

      expect(opts.nodeStyle).toBe('cards')
      expect(opts.nodeBorderWidth?.(root)).toBeGreaterThan(opts.nodeBorderWidth!(level1))
      expect(opts.nodeBorderWidth?.(level1)).toBeGreaterThan(opts.nodeBorderWidth!(level2Branch))
      expect(opts.nodeBorderWidth?.(level2Branch)).toBeGreaterThan(opts.nodeBorderWidth!(deepLeaf))
      expect(opts.nodeRadius?.(root)).toBeGreaterThan(opts.nodeRadius!(deepLeaf))
      expect(opts.nodeFill?.(root)).not.toBe(opts.nodeFill?.(deepLeaf))
      expect(opts.nodeBorder?.(root)).not.toBe(opts.nodeBorder?.(deepLeaf))
    }
  })

  it('builds minimal style with no cards, thin connectors, and softened colors unless document owns color', () => {
    const minimalOpts = createNodeStyleOptions({
      nodeStyle: 'minimal',
      themeKey: 'tokyonight',
      backgroundColor: '#1a1b26',
      textColor: '#c0caf5',
      branchColor,
    })
    const root = mockNode(1, true)
    const leaf = mockNode(4, false)
    expect(minimalOpts.nodeStyle).toBe('minimal')
    expect(minimalOpts.nodeFill?.(root)).toBe('transparent')
    expect(minimalOpts.nodeBorderWidth?.(root)).toBe(0)
    expect(minimalOpts.lineWidth?.(root)).toBeLessThanOrEqual(1.5)
    expect(minimalOpts.lineWidth?.(leaf)).toBeLessThan(minimalOpts.lineWidth!(root))
    expect(minimalOpts.color?.(leaf)).not.toBe('#3b82f6')

    const preserved = createNodeStyleOptions({
      nodeStyle: 'minimal',
      themeKey: 'tokyonight',
      backgroundColor: '#1a1b26',
      textColor: '#c0caf5',
      branchColor,
      preserveDocumentColors: true,
    })
    expect(preserved.color?.(leaf)).toBe('#3b82f6')
  })

  it('migrates legacy markmapEnhancedTheme boolean preferences properly', () => {
    expect(migrateMarkmapNodeStyle({ markmapEnhancedTheme: true })).toBe('cards')
    expect(migrateMarkmapNodeStyle({ markmapEnhancedTheme: false })).toBe('classic')
    expect(migrateMarkmapNodeStyle({ markmapNodeStyle: 'minimal', markmapEnhancedTheme: false })).toBe('minimal')
    expect(migrateMarkmapNodeStyle({ markmapNodeStyle: 'card' })).toBe('cards')
  })
})
