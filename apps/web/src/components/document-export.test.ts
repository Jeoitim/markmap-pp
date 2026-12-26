import { describe, expect, it } from 'vitest'
import { DOCUMENT_THEME_TOKENS, renderDocumentHtml } from './document-export'

describe('renderDocumentHtml', () => {
  it('strips YAML frontmatter and uses frontmatter title', async () => {
    const html = await renderDocumentHtml({
      markdown: '---\ntitle: 测试文档\noptions:\n  colorFreezeLevel: 2\n---\n\n# 标题\n\n正文内容。',
      title: 'fallback',
      themeKey: 'catppuccin-latte',
      fontFamily: 'Inter, sans-serif',
      fontSize: 15,
      fontWeight: 400,
    })

    expect(html).toContain('<title>测试文档</title>')
    expect(html).not.toContain('colorFreezeLevel')
    expect(html).toContain('<h1>标题</h1>')
    expect(html).toContain('正文内容。')
  })

  it('applies community theme tokens for light and dark presets', async () => {
    const lightHtml = await renderDocumentHtml({
      markdown: '# Light',
      title: 'Light',
      themeKey: 'catppuccin-latte',
      fontFamily: 'Inter, sans-serif',
      fontSize: 14,
      fontWeight: 400,
    })
    expect(lightHtml).toContain(`--doc-bg: ${DOCUMENT_THEME_TOKENS['catppuccin-latte'].bg}`)
    expect(lightHtml).toContain('color-scheme: light')

    const darkHtml = await renderDocumentHtml({
      markdown: '# Dark',
      title: 'Dark',
      themeKey: 'dracula',
      fontFamily: 'Inter, sans-serif',
      fontSize: 14,
      fontWeight: 400,
    })
    expect(darkHtml).toContain(`--doc-bg: ${DOCUMENT_THEME_TOKENS.dracula.bg}`)
    expect(darkHtml).toContain('color-scheme: dark')
  })

  it('renders inline formatting, GFM tables, task lists, highlighted code, and strips scripts', async () => {
    const markdown = [
      '# 富文本',
      '',
      '<u>下划线</u> 与 <span style="color:#dd1144">红色</span> 与 ==高亮==',
      '',
      '| 列 A | 列 B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '- [x] 已完成',
      '- [ ] 待办',
      '',
      '```js',
      'const x = 42',
      '```',
      '',
      '<script>alert(1)</script>',
    ].join('\n')

    const html = await renderDocumentHtml({
      markdown,
      title: 'Rich',
      themeKey: 'tokyonight',
      fontFamily: 'Inter, sans-serif',
      fontSize: 15,
      fontWeight: 400,
      forPrint: true,
    })

    expect(html).toContain('<u>下划线</u>')
    expect(html).toContain('color:#dd1144')
    expect(html).toContain('<mark>高亮</mark>')
    expect(html).toContain('<table>')
    expect(html).toContain('已完成')
    expect(html).toContain('<svg')
    expect(html).toContain('hljs-keyword')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('alert(1)')
    expect(html).toContain('@page { size: A4; margin: 16mm 18mm; }')
    expect(html).toContain('print-color-adjust: exact')
  })
})
