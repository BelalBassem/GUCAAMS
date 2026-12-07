// One interface over the language models the AI Advisor Assistant can use. The agent only talks
// to `chat` and `ping`, so moving from the local demo (Ollama) to a hosted API or a university GPU
// server (vLLM, LM Studio and other OpenAI-compatible servers) is a configuration change only.
//
// Normalized messages: { role: 'system'|'user'|'assistant'|'tool', content, toolCalls?, toolCallId?, name? }
// Normalized reply:    { content, toolCalls: [{ id, name, arguments }], usage: { promptTokens, completionTokens } }

export const PROVIDERS = Object.freeze(['ollama', 'openai-compatible', 'none']);

export function llmSettings(env = process.env) {
  const name = String(env.AI_PROVIDER ?? 'none').trim().toLowerCase() || 'none';
  const provider = PROVIDERS.includes(name) ? name : 'none';
  return {
    provider,
    baseUrl: String(env.AI_BASE_URL ?? (provider === 'ollama' ? 'http://localhost:11434' : '')).replace(/\/+$/, ''),
    model: String(env.AI_MODEL ?? (provider === 'ollama' ? 'qwen3:8b' : '')).trim(),
    apiKey: env.AI_API_KEY ? String(env.AI_API_KEY) : null,
    requestTimeoutMs: Number(env.AI_REQUEST_TIMEOUT_MS) > 0 ? Number(env.AI_REQUEST_TIMEOUT_MS) : 60000,
  };
}

export const llmError = (message, code = 'LLM_UNAVAILABLE') => Object.assign(new Error(message), { code });

async function postJson(url, body, { headers = {}, signal, timeoutMs, fetchImpl = fetch }) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
    .catch((error) => { throw llmError(error.name === 'TimeoutError' ? 'The model took too long to answer' : 'The model server is unreachable',
      error.name === 'TimeoutError' ? 'LLM_TIMEOUT' : 'LLM_UNAVAILABLE'); });
  if (!response.ok) {
    // Keep the server's own reason (e.g. Ollama's "llama-server process has terminated") for the run's steps.
    const detail = await response.json().then((body) => body?.error?.message ?? body?.error, () => null).catch(() => null);
    throw Object.assign(llmError(`The model server answered ${response.status}`, response.status === 404 ? 'LLM_MODEL_MISSING' : 'LLM_UNAVAILABLE'),
      { detail: typeof detail === 'string' ? detail.slice(0, 160) : null });
  }
  return response.json();
}
const parseArguments = (value) => {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value ?? '{}'); } catch { return {}; }
};
const toolSpecs = (tools = []) => tools.map(({ name, description, parameters }) => ({ type: 'function', function: { name, description, parameters } }));

function ollamaProvider(settings, fetchImpl) {
  const toOllama = (message) => message.role === 'tool'
    ? { role: 'tool', content: message.content, tool_name: message.name }
    : { role: message.role, content: message.content ?? '',
      ...(message.toolCalls?.length ? { tool_calls: message.toolCalls.map((call) => ({ function: { name: call.name, arguments: call.arguments } })) } : {}) };
  return {
    name: 'ollama', model: settings.model, local: true,
    async chat({ messages, tools, format, signal, temperature = 0.2 }) {
      const reply = await postJson(`${settings.baseUrl}/api/chat`, {
        model: settings.model, messages: messages.map(toOllama), stream: false, think: false,
        ...(tools?.length ? { tools: toolSpecs(tools) } : {}), ...(format ? { format } : {}), options: { temperature },
      }, { signal, timeoutMs: settings.requestTimeoutMs, fetchImpl });
      return { content: reply.message?.content ?? '',
        toolCalls: (reply.message?.tool_calls ?? []).map((call, index) => ({ id: `call_${index}`, name: call.function?.name, arguments: parseArguments(call.function?.arguments) })),
        usage: { promptTokens: reply.prompt_eval_count ?? 0, completionTokens: reply.eval_count ?? 0 } };
    },
    async ping() {
      const timeout = AbortSignal.timeout(2500);
      const response = await fetchImpl(`${settings.baseUrl}/api/tags`, { signal: timeout }).catch(() => null);
      if (!response?.ok) return { available: false, reason: 'Ollama is not running' };
      const { models = [] } = await response.json();
      const installed = models.some((row) => row.name === settings.model || row.model === settings.model);
      return installed ? { available: true } : { available: false, reason: `Model ${settings.model} is not pulled` };
    },
  };
}

function openAiCompatibleProvider(settings, fetchImpl) {
  const headers = settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {};
  const toOpenAi = (message) => {
    if (message.role === 'tool') return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
    return { role: message.role, content: message.content ?? '',
      ...(message.toolCalls?.length ? { tool_calls: message.toolCalls.map((call) => ({ id: call.id, type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) } })) } : {}) };
  };
  return {
    name: 'openai-compatible', model: settings.model, local: /localhost|127\.0\.0\.1/.test(settings.baseUrl),
    async chat({ messages, tools, format, signal, temperature = 0.2 }) {
      const reply = await postJson(`${settings.baseUrl}/chat/completions`, {
        model: settings.model, messages: messages.map(toOpenAi), temperature,
        ...(tools?.length ? { tools: toolSpecs(tools) } : {}),
        ...(format ? { response_format: { type: 'json_schema', json_schema: { name: 'result', schema: format } } } : {}),
      }, { headers, signal, timeoutMs: settings.requestTimeoutMs, fetchImpl });
      const message = reply.choices?.[0]?.message ?? {};
      return { content: message.content ?? '',
        toolCalls: (message.tool_calls ?? []).map((call) => ({ id: call.id, name: call.function?.name, arguments: parseArguments(call.function?.arguments) })),
        usage: { promptTokens: reply.usage?.prompt_tokens ?? 0, completionTokens: reply.usage?.completion_tokens ?? 0 } };
    },
    async ping() {
      if (!settings.baseUrl || !settings.model) return { available: false, reason: 'AI_BASE_URL and AI_MODEL are required' };
      const response = await fetchImpl(`${settings.baseUrl}/models`, { headers, signal: AbortSignal.timeout(2500) }).catch(() => null);
      return response?.ok ? { available: true } : { available: false, reason: 'The model server is unreachable' };
    },
  };
}

const noneProvider = {
  name: 'none', model: null, local: true,
  async chat() { throw llmError('No language model is configured', 'LLM_DISABLED'); },
  async ping() { return { available: false, reason: 'No language model is configured (engine only)' }; },
};

export function createLlmProvider(env = process.env, { fetchImpl = fetch } = {}) {
  const settings = llmSettings(env);
  if (settings.provider === 'ollama') return ollamaProvider(settings, fetchImpl);
  if (settings.provider === 'openai-compatible') return openAiCompatibleProvider(settings, fetchImpl);
  return noneProvider;
}
