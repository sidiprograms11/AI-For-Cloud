// Passerelle HTTP de Kora : conversations de l'utilisateur et réponses générées.
// Les lectures et le message utilisateur passent par le jeton de l'utilisateur (RLS).
// La réponse de l'assistant, le contexte et les quotas passent par la clé serveur,
// uniquement après vérification de la session et de la propriété de la conversation.
import { buildSystemInstruction, buildUserContent, HISTORY_LIMIT, type KoraContext } from './prompt.ts'
import { LlmError, type LlmProvider } from './llm.ts'

export type KoraEnvironment = {
  url: string
  publicKey: string
  serviceKey: string
  allowedOrigins: string[]
  llm: LlmProvider
  limits: { perMinute: number; perDay: number; globalPerDay: number }
}

const uuid = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const MAX_BODY = 16000
const MAX_MESSAGE = 2000

export function resolveRoute(method: string, path: string) {
  if (path === '/conversations') {
    if (method === 'GET') return { action: 'list' as const }
    if (method === 'POST') return { action: 'create' as const }
  }
  const match = path.match(new RegExp(`^/conversations/(${uuid})/messages$`))
  if (match && method === 'GET') return { action: 'messages' as const, conversationId: match[1] }
  if (match && method === 'POST') return { action: 'send' as const, conversationId: match[1] }
  return null
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export function createHandler(env: KoraEnvironment, requestFetch: typeof fetch = fetch) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('origin')
    const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Vary': 'Origin' })
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })
    if (origin && !env.allowedOrigins.includes(origin)) return json({ detail: 'Origine non autorisée.' }, 403)
    if (origin) headers.set('Access-Control-Allow-Origin', origin)
    headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info')
    headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    const auth = request.headers.get('authorization')
    if (!auth?.match(/^Bearer\s+\S+$/)) return json({ detail: 'Connexion requise.' }, 401)
    if (!env.url || !env.publicKey || !env.serviceKey) return json({ detail: 'Service non configuré.' }, 503)
    const path = new URL(request.url).pathname.replace(/^.*\/kora-chat/, '').replace(/\/$/, '')
    const route = resolveRoute(request.method, path)
    if (!route) return json({ detail: 'Opération introuvable.' }, 404)
    const requestId = crypto.randomUUID()
    headers.set('X-Request-Id', requestId)

    const asUser = (rest: string, init: RequestInit = {}) => requestFetch(`${env.url}/rest/v1/${rest}`, {
      ...init, signal: AbortSignal.timeout(10000),
      headers: { apikey: env.publicKey, Authorization: auth, 'Content-Type': 'application/json', Prefer: 'return=representation', ...init.headers },
    })
    const asServer = (rest: string, init: RequestInit = {}) => requestFetch(`${env.url}/rest/v1/${rest}`, {
      ...init, signal: AbortSignal.timeout(10000),
      headers: { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...init.headers },
    })
    const rows = async (response: Response) => {
      if (!response.ok) throw new HttpError(503, 'Données indisponibles.')
      return await response.json() as Record<string, unknown>[]
    }
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const response = await asServer(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) })
      if (!response.ok) {
        const error = await response.json().catch(() => ({})) as { code?: string; message?: string }
        const status = /^PT(401|422|429|503)$/.test(error.code ?? '') ? Number(error.code!.slice(2)) : 503
        throw new HttpError(status, status === 503 && error.code !== 'PT503' ? 'Données indisponibles.' : error.message ?? 'Erreur.')
      }
      return response.json()
    }
    const readBody = async () => {
      if (Number(request.headers.get('content-length')) > MAX_BODY) throw new HttpError(413, 'Données trop volumineuses.')
      const text = await request.text()
      if (new TextEncoder().encode(text).length > MAX_BODY) throw new HttpError(413, 'Données trop volumineuses.')
      let payload: unknown
      try { payload = text ? JSON.parse(text) : {} } catch { throw new HttpError(422, 'JSON invalide.') }
      if (!payload || Array.isArray(payload) || typeof payload !== 'object') throw new HttpError(422, 'Objet JSON attendu.')
      return payload as Record<string, unknown>
    }
    const ownConversation = async (id: string) => {
      const found = await rows(await asUser(`conversations?id=eq.${id}&select=id&limit=1`))
      if (!found.length) throw new HttpError(404, 'Conversation introuvable.')
    }

    try {
      const authResponse = await requestFetch(`${env.url}/auth/v1/user`, {
        headers: { apikey: env.publicKey, Authorization: auth }, signal: AbortSignal.timeout(8000),
      })
      if (!authResponse.ok) return json({ detail: authResponse.status >= 500 ? 'Service d’identité indisponible.' : 'Session invalide.' }, authResponse.status >= 500 ? 503 : 401)
      const user = await authResponse.json() as { id?: string }
      if (!user.id || !new RegExp(`^${uuid}$`).test(user.id)) return json({ detail: 'Session invalide.' }, 401)

      if (route.action === 'list') {
        return json(await rows(await asUser('conversations?select=id,title,status,created_at,updated_at&order=updated_at.desc&limit=30')))
      }
      if (route.action === 'create') {
        const payload = await readBody()
        const rawTitle = typeof payload.title === 'string' ? payload.title.replace(/\s+/g, ' ').trim() : ''
        if (rawTitle.length > 120) throw new HttpError(422, 'Titre trop long (120 caractères au plus).')
        const created = await rows(await asUser('conversations?select=id,title,status,created_at,updated_at', {
          method: 'POST', body: JSON.stringify({ owner_id: user.id, title: rawTitle || 'Nouvelle conversation' }),
        }))
        return json(created[0], 201)
      }
      if (route.action === 'messages') {
        await ownConversation(route.conversationId)
        return json(await rows(await asUser(`messages?conversation_id=eq.${route.conversationId}&select=id,role,content,status,created_at&order=created_at.asc&limit=200`)))
      }

      // Envoi d'un message à Kora.
      const payload = await readBody()
      const content = typeof payload.content === 'string' ? payload.content.trim() : ''
      if (!content) throw new HttpError(422, 'Le message ne peut pas être vide.')
      if (content.length > MAX_MESSAGE) throw new HttpError(422, `Le message doit contenir au plus ${MAX_MESSAGE} caractères.`)
      await ownConversation(route.conversationId)
      const reservation = await rpc('kora_reserve_request', {
        p_owner: user.id, p_provider: env.llm.name, p_model: env.llm.model,
        p_per_minute: env.limits.perMinute, p_per_day: env.limits.perDay, p_global_per_day: env.limits.globalPerDay,
      }) as string
      const history = (await rows(await asUser(`messages?conversation_id=eq.${route.conversationId}&select=role,content&order=created_at.desc&limit=${HISTORY_LIMIT}`))).reverse()
      const userMessage = (await rows(await asUser('messages?select=id,role,content,status,created_at', {
        method: 'POST', body: JSON.stringify({ conversation_id: route.conversationId, role: 'user', content }),
      })))[0]
      let context: KoraContext = { release_id: null, release_version: null, instructions: null, sources: [] }
      try { context = await rpc('kora_context', { p_question: content }) as KoraContext } catch { /* Kora répond sans base de connaissances. */ }
      let result
      try {
        result = await env.llm.generate(buildSystemInstruction(context), buildUserContent(history as never, content, context))
      } catch (error) {
        await rpc('kora_finish_request', { p_request_id: reservation, p_status: 'failed' }).catch(() => undefined)
        if (error instanceof LlmError) {
          console.warn(JSON.stringify({ request_id: requestId, event: 'llm_error', detail: error.message }))
          return json({ detail: 'Kora est momentanément indisponible. Réessayez dans un instant.', request_id: requestId, user_message: userMessage }, 503)
        }
        throw error
      }
      await rpc('kora_finish_request', { p_request_id: reservation, p_status: 'completed', p_input_tokens: result.inputTokens, p_output_tokens: result.outputTokens }).catch(() => undefined)
      const assistantMessage = (await rows(await asServer('messages?select=id,role,content,status,created_at', {
        method: 'POST', body: JSON.stringify({ conversation_id: route.conversationId, role: 'assistant', content: result.text }),
      })))[0]
      await asServer(`conversations?id=eq.${route.conversationId}`, { method: 'PATCH', body: JSON.stringify({ updated_at: new Date().toISOString() }) }).catch(() => undefined)
      return json({
        user_message: userMessage,
        assistant_message: assistantMessage,
        knowledge: {
          release_version: context.release_version,
          sources: context.sources.map((source) => ({ title: source.title, provider: source.provider, url: source.url ?? null })),
        },
      }, 201)
    } catch (error) {
      if (error instanceof HttpError) return json({ detail: error.message, request_id: requestId }, error.status)
      console.error(JSON.stringify({ request_id: requestId, event: 'unexpected_error', name: (error as Error).name }))
      return json({ detail: 'Service temporairement indisponible.', request_id: requestId }, 503)
    }
  }
}
