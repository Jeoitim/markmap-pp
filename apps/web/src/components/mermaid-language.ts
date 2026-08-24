import { StreamLanguage } from '@codemirror/language'

interface MermaidLanguageState {
  directive: boolean
}

const declaration = /^(?:architecture-beta|block-beta|c4context|c4container|c4component|c4deployment|c4dynamic|classDiagram|erDiagram|flowchart|gantt|gitGraph|graph|journey|kanban|mindmap|packet-beta|pie|quadrantChart|requirementDiagram|sankey-beta|sequenceDiagram|stateDiagram-v2|stateDiagram|timeline|xychart-beta)\b/i
const keyword = /^(?:accDescription|accTitle|activate|actor|alt|and|autonumber|break|class|classDef|click|critical|dateFormat|deactivate|direction|else|end|excludes|linkStyle|loop|note|opt|over|par|participant|rect|section|style|subgraph|title|todayMarker)\b/i
const valueKeyword = /^(?:as|bottom|false|left|off|on|right|top|true)\b/i

export const mermaidLanguage = StreamLanguage.define<MermaidLanguageState>({
  startState: () => ({ directive: false }),
  token(stream, state) {
    if (state.directive) {
      if (stream.match(/^.*?}%%/)) state.directive = false
      else stream.skipToEnd()
      return 'meta'
    }
    if (stream.eatSpace()) return null
    if (stream.match(/^%%\{/)) {
      state.directive = !stream.match(/^.*?}%%/)
      if (state.directive) stream.skipToEnd()
      return 'meta'
    }
    if (stream.match(/^%%.*/)) return 'comment'
    if (stream.match(/^#(?![\da-f]{3,8}\b).*/i)) return 'comment'
    if (stream.match(/^"(?:\\.|[^"\\])*"?/)) return 'string'
    if (stream.match(/^'(?:\\.|[^'\\])*'?/)) return 'string'
    if (stream.match(/^(?:--?>|--?x|--?o|==>|-.->|<--?>|<->|->>|-->>|<<->>|<<-->>|:::+|~~~|---+|===+)/)) return 'operator'
    if (stream.match(/^(?:\d+(?:\.\d+)?%?|\d{4}-\d{2}-\d{2})\b/)) return 'number'
    if (stream.match(declaration)) return 'typeName'
    if (stream.match(keyword)) return 'keyword'
    if (stream.match(valueKeyword)) return 'bool'
    if (stream.match(/^[A-Za-z_][\w-]*(?=\s*(?:\[|\(|\{|:))/)) return 'variableName'
    if (stream.match(/^[[\]{}()|:;,]/)) return 'punctuation'
    stream.next()
    return null
  },
  languageData: {
    commentTokens: { line: '%%' },
    closeBrackets: { brackets: ['(', '[', '{', '"', "'"] },
  },
})
