import type { Api, Model, ModelThinkingLevel, ProviderStreams } from '@earendil-works/pi-ai'
import { createModels, createProvider, getSupportedThinkingLevels } from '@earendil-works/pi-ai/models'
import { builtinProviders } from '@earendil-works/pi-ai/providers/all'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { googleGenerativeAIApi } from '@earendil-works/pi-ai/api/google-generative-ai.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy'
import { azureOpenAIResponsesApi } from '@earendil-works/pi-ai/api/azure-openai-responses.lazy'
import { mistralConversationsApi } from '@earendil-works/pi-ai/api/mistral-conversations.lazy'
import { piMessagesApi } from '@earendil-works/pi-ai/api/pi-messages.lazy'
import { desktopApi } from './desktop-api'
import { loadLocalSetting, saveLocalSetting } from './github-sync'

export type AgentProviderId = string
export type AgentApiProtocol = 'anthropic' | 'openai-chat' | 'openai-responses' | 'gemini' | 'mistral' | 'pi-messages'
export type AgentThinking = ModelThinkingLevel | 'default'
export type AgentThinkingLevels = Partial<Record<ModelThinkingLevel, string>>
export const agentThinkingLevels: readonly ModelThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

export interface AgentProviderProfile {
  apiKey: string
  baseUrl: string
  model: string
  apiProtocol?: AgentApiProtocol
}

export interface AgentProviderConfig extends AgentProviderProfile {
  provider: AgentProviderId
  providerProfiles: Partial<Record<AgentProviderId, AgentProviderProfile>>
  maxTokens: number
  temperature: number
  permissionMode: 'confirm' | 'auto'
  thinking: Record<string, AgentThinking>
  thinkingOverrides?: Record<string, AgentThinkingLevels>
  showThinking: boolean
}

const protocolByApi: Partial<Record<Api, AgentApiProtocol>> = {
  'anthropic-messages': 'anthropic',
  'google-generative-ai': 'gemini',
  'openai-completions': 'openai-chat',
  'openai-responses': 'openai-responses',
  'azure-openai-responses': 'openai-responses',
  'mistral-conversations': 'mistral',
  'pi-messages': 'pi-messages',
}

const providerApis: Partial<Record<Api, () => ProviderStreams>> = {
  'anthropic-messages': anthropicMessagesApi,
  'google-generative-ai': googleGenerativeAIApi,
  'openai-completions': openAICompletionsApi,
  'openai-responses': openAIResponsesApi,
  'azure-openai-responses': azureOpenAIResponsesApi,
  'mistral-conversations': mistralConversationsApi,
  'pi-messages': piMessagesApi,
}

const apiByProtocol = {
  anthropic: 'anthropic-messages',
  gemini: 'google-generative-ai',
  'openai-chat': 'openai-completions',
  'openai-responses': 'openai-responses',
  mistral: 'mistral-conversations',
  'pi-messages': 'pi-messages',
} as const satisfies Record<AgentApiProtocol, Api>

const piProviders = new Map(builtinProviders()
  .filter((provider) => provider.auth.apiKey && provider.getModels().some((model) => protocolByApi[model.api]))
  .map((provider) => [provider.id, provider]))

export const providerDefinitions = [
  ...Array.from(piProviders.values(), (provider) => ({ id: provider.id, label: provider.name })),
  { id: 'custom', label: '自定义' },
]

const legacyProviders: Record<string, string> = {
  gemini: 'google',
  mimo: 'xiaomi',
  moonshot: 'moonshotai-cn',
  zhipu: 'zai-coding-cn',
}

const STORAGE_KEY = 'agent-provider-config'

export const defaultAgentProviderConfig: AgentProviderConfig = {
  provider: 'deepseek', apiKey: '', baseUrl: 'https://api.deepseek.com', model: 'deepseek-v4-flash',
  providerProfiles: {}, maxTokens: 16000, temperature: 0.3, permissionMode: 'confirm', thinking: {}, showThinking: true,
}

export function providerDefinition(id: AgentProviderId) {
  return providerDefinitions.find((item) => item.id === id) ?? { id, label: id.startsWith('custom:') ? id.slice('custom:'.length) : '自定义' }
}

export function providerModels(id: AgentProviderId) {
  return (piProviders.get(id)?.getModels() ?? []).filter((model) => protocolByApi[model.api])
}

export function newProviderProfile(id: AgentProviderId): AgentProviderProfile {
  const model = providerModels(id)[0]
  return { apiKey: '', baseUrl: model?.baseUrl || piProviders.get(id)?.baseUrl || '', model: model?.id ?? '' }
}

function builtinModel(config: Pick<AgentProviderConfig, 'provider' | 'model'>) {
  return providerModels(config.provider).find((model) => model.id === config.model)
}

export function defaultAgentApiProtocol(config: Pick<AgentProviderConfig, 'provider' | 'model' | 'baseUrl'>): AgentApiProtocol {
  if (config.provider === 'deepseek' && /\/anthropic\/?$/i.test(config.baseUrl)) return 'anthropic'
  const model = builtinModel(config) ?? providerModels(config.provider)[0]
  return (model && protocolByApi[model.api]) ?? 'openai-chat'
}

function cleanEndpoint(value: string) {
  const url = new URL(value.trim())
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Base URL 必须是有效的 HTTP(S) 服务地址，且不能包含凭据、查询参数或片段。')
  }
  return url.href.replace(/\/+$/, '')
}

export function resolveAgentModel(config: AgentProviderConfig): Model<Api> {
  const id = config.model.trim()
  const builtin = builtinModel({ provider: config.provider, model: id })
  const defaultProtocol = defaultAgentApiProtocol(config)
  const protocol = config.apiProtocol ?? defaultProtocol
  const api = config.provider === 'azure' && protocol === 'openai-responses'
    ? 'azure-openai-responses'
    : apiByProtocol[protocol]
  const baseUrl = config.baseUrl.trim() || builtin?.baseUrl || piProviders.get(config.provider)?.baseUrl || ''
  if (builtin?.api === api && !config.baseUrl.trim()) return builtin
  if (builtin?.api === api && builtin.baseUrl.replace(/\/+$/, '') === baseUrl.replace(/\/+$/, '')) return builtin
  return {
    id, name: builtin?.name ?? id, provider: config.provider, api, baseUrl,
    input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: builtin?.contextWindow ?? 32000, maxTokens: builtin?.maxTokens ?? 32000,
    reasoning: builtin?.api === api && builtin.reasoning,
    ...(builtin?.api === api ? { thinkingLevelMap: builtin.thinkingLevelMap } : {}),
  }
}

export function thinkingKey(config: AgentProviderConfig) {
  const model = resolveAgentModel(config)
  return JSON.stringify([config.provider, model.api, model.baseUrl.trim().replace(/\/+$/, ''), model.id])
}

export function agentThinking(config: AgentProviderConfig) {
  const model = resolveAgentModel(config)
  const key = thinkingKey(config)
  const detected = model.reasoning ? getSupportedThinkingLevels(model) : []
  const override = config.thinkingOverrides?.[key]
  const levels = override ? agentThinkingLevels.filter((level) => Object.hasOwn(override, level)) : detected
  const saved = config.thinking[key]
  const selected: AgentThinking = saved && saved !== 'default' && levels.includes(saved) ? saved : 'default'
  return { levels, selected }
}

export function defaultAgentThinkingValue(config: AgentProviderConfig, level: ModelThinkingLevel) {
  const model = resolveAgentModel(config)
  return model.thinkingLevelMap?.[level] ?? (level === 'off' && (model.api.startsWith('openai') || model.api === 'azure-openai-responses') ? 'none' : level)
}

function isLocalService(url: URL) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
}

export function isAgentConfigured(config: AgentProviderConfig) {
  try {
    const model = resolveAgentModel(config)
    const url = new URL(cleanEndpoint(model.baseUrl))
    return Boolean(model.id && (config.apiKey.trim() || isLocalService(url)))
  } catch { return false }
}

export function createAgentRuntime(config: AgentProviderConfig) {
  const selected = resolveAgentModel(config)
  if (!selected.id) throw new Error('请先选择或填写模型名称。')
  if (!selected.baseUrl.trim()) throw new Error('请先填写 Base URL。')
  const thinking = agentThinking(config).selected
  const override = config.thinkingOverrides?.[thinkingKey(config)]
  const model: Model<Api> = { ...selected, baseUrl: cleanEndpoint(selected.baseUrl) }
  if (thinking !== 'default' && override && Object.hasOwn(override, thinking)) {
    model.reasoning = true
    model.thinkingLevelMap = { ...model.thinkingLevelMap, [thinking]: override[thinking]?.trim() || defaultAgentThinkingValue(config, thinking) }
    if (model.api === 'openai-completions') model.compat = { ...model.compat, supportsReasoningEffort: true }
  }
  const apiKey = config.apiKey.trim()
  if (!apiKey && !isLocalService(new URL(model.baseUrl))) throw new Error('请先在 AI 配置中填写 API 密钥。')

  const models = createModels()
  const provider = piProviders.get(config.provider)
  const native = provider?.getModels().find((item) => item.id === model.id && item.api === model.api)
  if (provider && native && cleanEndpoint(native.baseUrl) === model.baseUrl && apiKey) {
    models.setProvider(provider)
  } else {
    const makeApi = providerApis[model.api]
    if (!makeApi) throw new Error('当前模型的 API 格式无法在此应用使用。')
    models.setProvider(createProvider({
      id: model.provider, models: [model], api: makeApi(),
      auth: { apiKey: { name: 'API key', resolve: async () => ({ auth: {} }) } },
    }))
  }
  return { models, model, apiKey: apiKey || 'local', thinking }
}

function normalizeProfile(source: Record<string, unknown>, fallback: AgentProviderProfile): AgentProviderProfile {
  const baseUrl = typeof source.baseUrl === 'string' ? source.baseUrl : fallback.baseUrl
  const sameEndpoint = baseUrl.trim().replace(/\/+$/, '') === fallback.baseUrl.trim().replace(/\/+$/, '')
  return {
    apiKey: typeof source.apiKey === 'string' ? source.apiKey : sameEndpoint ? fallback.apiKey : '',
    baseUrl,
    model: typeof source.model === 'string' ? source.model : fallback.model,
    apiProtocol: typeof source.apiProtocol === 'string' && Object.hasOwn(apiByProtocol, source.apiProtocol)
      ? source.apiProtocol as AgentApiProtocol : fallback.apiProtocol,
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function normalizeAgentConfig(value: unknown, fallback = defaultAgentProviderConfig, importing = false): AgentProviderConfig {
  if (!record(value)) return fallback
  const mapId = (id: string) => {
    if (Object.hasOwn(legacyProviders, id)) return legacyProviders[id]
    if (piProviders.has(id) || id === 'custom' || /^custom:[a-z0-9_-]{1,40}$/i.test(id)) return id
    return /^[a-z0-9_-]{1,40}$/i.test(id) ? `custom:${id}` : 'custom'
  }
  const originalId = typeof value.provider === 'string' ? value.provider : fallback.provider
  const provider = mapId(originalId)
  const profiles = { ...fallback.providerProfiles }
  if (record(value.providerProfiles)) {
    for (const [id, profile] of Object.entries(value.providerProfiles)) {
      if (!record(profile)) continue
      const mapped = mapId(id)
      profiles[mapped] = normalizeProfile(profile, profiles[mapped] ?? newProviderProfile(mapped))
    }
  }
  const profile = normalizeProfile(value, provider === fallback.provider && originalId === provider
    ? fallback : profiles[provider] ?? newProviderProfile(provider))
  const migrateMistralUrl = (setting: AgentProviderProfile) => setting.apiProtocol
    || !/^https:\/\/api\.mistral\.ai\/v1\/?$/i.test(setting.baseUrl) ? setting
    : { ...setting, baseUrl: 'https://api.mistral.ai' }
  if (profiles.mistral) profiles.mistral = migrateMistralUrl(profiles.mistral)
  const config: AgentProviderConfig = {
    ...fallback, ...(provider === 'mistral' ? migrateMistralUrl(profile) : profile), provider, providerProfiles: profiles,
    maxTokens: typeof value.maxTokens === 'number' ? Math.min(32000, Math.max(128, value.maxTokens)) : fallback.maxTokens,
    temperature: typeof value.temperature === 'number' ? Math.min(2, Math.max(0, value.temperature)) : fallback.temperature,
    permissionMode: !importing && value.permissionMode === 'auto' ? 'auto' : 'confirm',
    thinking: { ...fallback.thinking },
    showThinking: typeof value.showThinking === 'boolean' ? value.showThinking : fallback.showThinking,
  }
  const levels: string[] = ['default', ...agentThinkingLevels]
  if (record(value.thinking)) {
    for (const [key, level] of Object.entries(value.thinking)) {
      if (key.startsWith('[') && typeof level === 'string' && levels.includes(level)) config.thinking[key] = level as AgentThinking
    }
  } else if (value.reasoningEnabled === true && typeof value.reasoningEffort === 'string' && levels.includes(value.reasoningEffort)) {
    config.thinking[thinkingKey(config)] = value.reasoningEffort as AgentThinking
  }
  if (record(value.thinkingOverrides)) {
    const overrides = { ...fallback.thinkingOverrides }
    for (const [key, entries] of Object.entries(value.thinkingOverrides)) {
      if (!key.startsWith('[') || !record(entries)) continue
      const enabled: AgentThinkingLevels = {}
      for (const level of agentThinkingLevels) {
        const mapping = entries[level]
        if (typeof mapping === 'string') enabled[level] = mapping.trim().slice(0, 80)
      }
      overrides[key] = enabled
    }
    config.thinkingOverrides = overrides
  }
  return config
}

export async function loadAgentProviderConfig() {
  const secure = desktopApi()?.secureCache
  if (secure) {
    const stored = await secure.get(STORAGE_KEY)
    if (stored) return normalizeAgentConfig(JSON.parse(stored))
  }
  const legacy = await loadLocalSetting<unknown>(STORAGE_KEY)
  const config = normalizeAgentConfig(legacy)
  if (secure && legacy) {
    await saveAgentProviderConfig(config)
    await saveLocalSetting(STORAGE_KEY, null)
  }
  return config
}

export async function saveAgentProviderConfig(config: AgentProviderConfig) {
  const secure = desktopApi()?.secureCache
  if (secure) await secure.set(STORAGE_KEY, JSON.stringify(config))
  else await saveLocalSetting(STORAGE_KEY, config)
}
