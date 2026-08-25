export type VisualInlineMark = 'strong' | 'emphasis' | 'strikethrough' | 'inlineCode'
export type VisualInlineStyle = 'underline' | `color:${string}` | `highlight:${string}`

const visualMarkSchemaNames: Record<VisualInlineMark, 'strong' | 'emphasis' | 'strike_through' | 'inlineCode'> = {
  strong: 'strong',
  emphasis: 'emphasis',
  strikethrough: 'strike_through',
  inlineCode: 'inlineCode',
}

export function visualMarkSchemaName(mark: VisualInlineMark) {
  return visualMarkSchemaNames[mark]
}
