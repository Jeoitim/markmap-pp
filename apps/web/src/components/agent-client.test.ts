import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentClientTestUtils, askAgent, type AgentMessage } from './agent-client'
import { agentThinking, defaultAgentProviderConfig, normalizeAgentConfig, providerModels, resolveAgentModel, thinkingKey } from './agent-provider'

const config = {
  ...defaultAgentProviderConfig, provider: 'custom', apiKey: 'test-key',
  baseUrl: 'https://example.test/v1', model: 'test-model', maxTokens: 4000,
}
const question: AgentMessage[] = [{ role: 'user', content: '整理计划' }]
const files = [{ path: 'notes/plan.md', content: '# 原始计划\n需要整理。' }]

function chunk(delta: Record<string, unknown>, finish: string | null = null) {
  return { id: 'chatcmpl-test', model: 'test-model', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] }
}

function toolCall(name: string, args: Record<string, unknown>, index = 0) {
  return { index, id: `call-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }
}

function sse(...chunks: unknown[]) {
  return new Response([...chunks.map((item) => `data: ${JSON.stringify(item)}\n\n`), 'data: [DONE]\n\n'].join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('Pi 供应商请求与仓库工具', () => {
  it('读取真实 SSE，并在 Edit 模式中即时交付正文和思考增量', async () => {
    const encoder = new TextEncoder()
    let emit!: (value: string) => void
    let finish!: () => void
    const stream = new ReadableStream({
      start(controller) {
        emit = (value) => controller.enqueue(encoder.encode(value))
        finish = () => controller.close()
      },
    })
    const fetch = vi.fn().mockResolvedValue(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }))
    vi.stubGlobal('fetch', fetch)
    const onDelta = vi.fn()
    const run = askAgent(config, 'edit', question, files, { onDelta })
    emit(`data: ${JSON.stringify(chunk({ reasoning_content: '正在阅读' }))}\n\ndata: ${JSON.stringify(chunk({ content: '先说明' }))}\n\n`)
    await vi.waitFor(() => expect(onDelta).toHaveBeenCalledWith({ content: '先说明' }))
    expect(onDelta).toHaveBeenCalledWith({ reasoning: '正在阅读' })
    expect(fetch).toHaveBeenCalledTimes(1)
    emit(`data: ${JSON.stringify(chunk({ content: '结果。' }, 'stop'))}\n\ndata: [DONE]\n\n`)
    finish()
    await expect(run).resolves.toMatchObject({ reply: '先说明结果。' })
  })

  it('将 Pi 工具结果送回模型，只登记成功验证的绑定提案', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(sse(chunk({ tool_calls: [
        toolCall('read_note', { path: 'notes/plan.md' }),
        toolCall('propose_note_change', { action: 'update', path: 'notes/plan.md', content: '# 新计划', reason: '拆分阶段' }, 1),
      ] }, 'tool_calls')))
      .mockResolvedValueOnce(sse(chunk({ content: '已整理。' }, 'stop')))
    vi.stubGlobal('fetch', fetch)
    const onOperation = vi.fn()
    const result = await askAgent(config, 'edit', question, files, { target: 'notes/main', onOperation })
    expect(result.proposals).toMatchObject([{ status: 'pending', content: '# 新计划', beforeContent: files[0].content, target: 'notes/main' }])
    expect(onOperation.mock.calls.map(([item]) => item.status)).toEqual(['running', 'succeeded', 'running', 'succeeded'])
    const payload = JSON.parse(fetch.mock.calls[1][1].body)
    expect(payload.messages).toEqual(expect.arrayContaining([expect.objectContaining({ role: 'tool', content: expect.stringContaining('原始计划') })]))
  })

  it('在 Chat 中只公开只读工具，Git 提交由用户入口处理', async () => {
    const fetch = vi.fn().mockResolvedValue(sse(chunk({ content: '你好。' }, 'stop')))
    vi.stubGlobal('fetch', fetch)
    await askAgent(config, 'chat', question, files)
    const body = JSON.parse(fetch.mock.calls[0][1].body)
    expect(body.stream).toBe(true)
    expect(body.tools.map((tool: { function: { name: string } }) => tool.function.name)).toContain('read_note')
    expect(body.tools.map((tool: { function: { name: string } }) => tool.function.name)).not.toContain('propose_note_change')
    expect(body.tools.map((tool: { function: { name: string } }) => tool.function.name)).not.toContain('request_git_commit')
  })

  it('恢复已保存的回答作为 Pi 多轮上下文', async () => {
    const fetch = vi.fn().mockResolvedValue(sse(chunk({ content: '续答。' }, 'stop')))
    vi.stubGlobal('fetch', fetch)
    const history: AgentMessage[] = [...question, { role: 'assistant', content: '前一轮回答。' }, { role: 'user', content: '继续' }]
    await expect(askAgent(config, 'chat', history, files)).resolves.toMatchObject({ reply: '续答。' })
    const payload = JSON.parse(fetch.mock.calls[0][1].body)
    expect(payload.messages).toEqual(expect.arrayContaining([expect.objectContaining({ role: 'assistant', content: '前一轮回答。' })]))
  })

  it('取消后停止调用后续模型请求和工具', async () => {
    const fetch = vi.fn().mockResolvedValue(sse(chunk({ tool_calls: [toolCall('read_git_history', {})] }, 'tool_calls')))
    vi.stubGlobal('fetch', fetch)
    const controller = new AbortController()
    const getGitContext = vi.fn(async () => '日志')
    const result = askAgent(config, 'chat', question, files, {
      signal: controller.signal, onOperation: () => controller.abort(), getGitContext,
    })
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    expect(getGitContext).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('搜索结果包含准确行号且有数量上限', () => {
    expect(agentClientTestUtils.searchFiles(files, '需要', 'notes/')).toEqual([{ path: 'notes/plan.md', line: 2, text: '需要整理。' }])
    expect(agentClientTestUtils.searchFiles([{ path: 'a.md', content: '匹配\n'.repeat(100) }], '匹配', '')).toHaveLength(40)
  })
})

describe('Pi 模型目录和设置迁移', () => {
  it('从目录识别 DeepSeek、MiMo 和 Gemini', () => {
    for (const provider of ['deepseek', 'xiaomi', 'google']) expect(providerModels(provider).length).toBeGreaterThan(0)
    const legacy = normalizeAgentConfig({ provider: 'mimo', apiKey: 'mimo-key', baseUrl: 'https://api.xiaomimimo.com/v1', model: 'mimo-v2.5-pro', webSearchEnabled: true })
    expect(legacy).toMatchObject({ provider: 'xiaomi', model: 'mimo-v2.5-pro', apiKey: 'mimo-key' })
    expect(resolveAgentModel(legacy).api).toBe('openai-completions')
    expect(legacy).not.toHaveProperty('webSearchEnabled')
  })

  it('只采用已选模型支持的档位，并按服务地址隔离偏好', () => {
    const model = providerModels('deepseek').find((entry) => entry.reasoning)!
    const base = { ...defaultAgentProviderConfig, model: model.id, baseUrl: model.baseUrl }
    const level = agentThinking(base).levels.find((item) => item !== 'off')!
    const selected = { ...base, thinking: { [thinkingKey(base)]: level } }
    expect(agentThinking(selected).selected).toBe(level)
    const custom = { ...selected, baseUrl: 'https://another.example' }
    expect(agentThinking(custom).selected).toBe('default')
    expect(agentThinking(config)).toEqual({ levels: [], selected: 'default' })
  })

  it('将勾选的自定义档位和 API 值应用于实际请求', async () => {
    const key = thinkingKey(config)
    const custom = normalizeAgentConfig({
      ...config, thinking: { [key]: 'max' }, thinkingOverrides: { [key]: { max: 'max', low: '' } },
    })
    expect(agentThinking(custom)).toEqual({ levels: ['low', 'max'], selected: 'max' })
    const fetch = vi.fn<typeof globalThis.fetch>(async () => sse(chunk({ content: '已完成。' }, 'stop')))
    vi.stubGlobal('fetch', fetch)
    await askAgent(custom, 'chat', question, files)
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).reasoning_effort).toBe('max')

    const disabled = { ...custom, thinkingOverrides: { [key]: { low: '' } } }
    expect(agentThinking(disabled)).toEqual({ levels: ['low'], selected: 'default' })
    await askAgent(disabled, 'chat', question, files)
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).not.toHaveProperty('reasoning_effort')
    expect(agentThinking({ ...custom, model: 'another-model' }).levels).toEqual([])
  })

  it('导入缺少密钥的不同地址不会带走旧密钥或启用自动执行', () => {
    const imported = normalizeAgentConfig({ provider: 'custom', baseUrl: 'https://another.example/v1', permissionMode: 'auto' }, config, true)
    expect(imported).toMatchObject({ apiKey: '', permissionMode: 'confirm' })
    expect(normalizeAgentConfig({ provider: 'custom', baseUrl: config.baseUrl }, config, true).apiKey).toBe(config.apiKey)
  })
})
