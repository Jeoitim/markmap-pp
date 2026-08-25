import { describe, expect, it } from 'vitest'
import { visualMarkSchemaName } from './visual-inline-format'

describe('visual Markdown inline formatting', () => {
  it('maps bubble actions to the actual Milkdown schema mark names', () => {
    expect(visualMarkSchemaName('strong')).toBe('strong')
    expect(visualMarkSchemaName('emphasis')).toBe('emphasis')
    expect(visualMarkSchemaName('strikethrough')).toBe('strike_through')
    expect(visualMarkSchemaName('inlineCode')).toBe('inlineCode')
  })
})
