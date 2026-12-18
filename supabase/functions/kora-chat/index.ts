import { createHandler } from './handler.ts'
import { geminiProvider, mockProvider } from './llm.ts'

const env = (name: string, fallback = '') => Deno.env.get(name) || fallback
const namedPublic = JSON.parse(env('SUPABASE_PUBLISHABLE_KEYS', '{}'))
const namedSecret = JSON.parse(env('SUPABASE_SECRET_KEYS', '{}'))
const number = (name: string, fallback: number) => {
  const value = Number(env(name))
  return Number.isInteger(value) && value > 0 ? value : fallback
}
const provider = env('KORA_LLM_PROVIDER', 'mock')
const geminiKey = env('GEMINI_API_KEY')
if (provider === 'gemini' && !geminiKey) throw new Error('GEMINI_API_KEY doit être défini pour KORA_LLM_PROVIDER=gemini.')

Deno.serve(createHandler({
  url: env('SUPABASE_URL'),
  publicKey: namedPublic.default || env('SUPABASE_PUBLISHABLE_KEY') || env('SUPABASE_ANON_KEY'),
  serviceKey: namedSecret.default || env('SUPABASE_SERVICE_ROLE_KEY'),
  allowedOrigins: env('KORA_ALLOWED_ORIGINS', 'https://ai-kora.cloud,https://www.ai-kora.cloud,https://kora-ai-for-cloud-prototype.sidigano8.chatgpt.site,http://127.0.0.1:5173,http://localhost:5173')
    .split(',').map((value) => value.trim()).filter(Boolean),
  llm: provider === 'gemini' ? geminiProvider(geminiKey, env('KORA_LLM_MODEL', 'gemini-3.5-flash-lite')) : mockProvider(),
  limits: {
    perMinute: number('KORA_PER_MINUTE_LIMIT', 5),
    perDay: number('KORA_DAILY_LIMIT_PER_USER', 30),
    globalPerDay: number('KORA_DAILY_LIMIT_GLOBAL', 500),
  },
}))
