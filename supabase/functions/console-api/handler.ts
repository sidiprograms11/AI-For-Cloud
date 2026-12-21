import { resolveWorkspaceRoute } from './workspace-routes.ts'
import { resolveFileRoute, knowledgeServices, handleFileRoute, KnowledgeError } from './knowledge-files.ts'

type Environment = { url: string; publicKey: string; allowedOrigins: string[]; storageKey?: string }

const uuid = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'

export function resolveRoute(method: string, path: string) {
  const workspace = resolveWorkspaceRoute(method, path)
  if (workspace) return { ...workspace, workspace: true }
  if (method === 'GET' && path === '/internal/me') return { action: 'me' }
  if (path === '/internal/cases') {
    if (method === 'GET') return { action: 'list' }
    if (method === 'POST') return { action: 'create' }
  }
  const caseMatch = path.match(new RegExp(`^/internal/cases/(${uuid})(/drafts)?$`))
  if (caseMatch && method === (caseMatch[2] ? 'POST' : 'GET')) {
    return { action: caseMatch[2] ? 'draft' : 'get', caseId: caseMatch[1] }
  }
  const versionMatch = path.match(new RegExp(`^/internal/cases/(${uuid})/versions/(${uuid})(?:/(tests|submit-review|approve|publish|rollback))?$`))
  if (versionMatch && method === (versionMatch[3] ? 'POST' : 'PATCH')) {
    return { action: versionMatch[3] === 'tests' ? 'test' : versionMatch[3] ?? 'edit', caseId: versionMatch[1], versionId: versionMatch[2] }
  }
  return null
}

export function createHandler(env: Environment, requestFetch: typeof fetch = fetch) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('origin')
    const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Vary': 'Origin' })
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })
    if (origin && !env.allowedOrigins.includes(origin)) return json({ detail: 'Origine non autorisée.' }, 403)
    if (origin) headers.set('Access-Control-Allow-Origin', origin)
    headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info, x-file-name')
    headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS')
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    const auth = request.headers.get('authorization')
    if (!auth?.match(/^Bearer\s+\S+$/)) return json({ detail: 'Connexion requise.' }, 401)
    if (!env.url || !env.publicKey) return json({ detail: 'Service non configuré.' }, 503)
    const path = new URL(request.url).pathname.replace(/^.*\/console-api/, '').replace(/\/$/, '')
    const fileRoute = resolveFileRoute(request.method, path)
    const route = fileRoute ?? resolveRoute(request.method, path)
    if (!route) return json({ detail: 'Opération introuvable.' }, 404)
    const requestId = crypto.randomUUID()
    headers.set('X-Request-Id', requestId)
    try {
      const authResponse = await requestFetch(`${env.url}/auth/v1/user`, {
        headers: { apikey: env.publicKey, Authorization: auth }, signal: AbortSignal.timeout(8000),
      })
      if (!authResponse.ok) return json({ detail: authResponse.status >= 500 ? 'Service d’identité indisponible.' : 'Session invalide.' }, authResponse.status >= 500 ? 503 : 401)
      if (fileRoute) return await handleFileRoute(fileRoute, request, knowledgeServices(env, auth, requestFetch), headers)
      const businessRoute = route as NonNullable<ReturnType<typeof resolveRoute>>
      let payload: unknown = {}
      if (request.method !== 'GET') {
        const maxBytes = 'workspace' in route ? 250000 : 16000
        if (Number(request.headers.get('content-length')) > maxBytes) return json({ detail: 'Données trop volumineuses.' }, 413)
        const text = await request.text()
        if (new TextEncoder().encode(text).length > maxBytes) return json({ detail: 'Données trop volumineuses.' }, 413)
        try { payload = text ? JSON.parse(text) : {} } catch { return json({ detail: 'JSON invalide.' }, 422) }
        if (!payload || Array.isArray(payload) || typeof payload !== 'object') return json({ detail: 'Objet JSON attendu.' }, 422)
      }
      const workspace = 'workspace' in businessRoute
      const knowledge = workspace && ['overview', 'get_item', 'save_item'].includes(businessRoute.action)
      const rpcBody = workspace
        ? { p_action: businessRoute.action, p_id: 'resourceId' in businessRoute ? businessRoute.resourceId : null, p_payload: payload }
        : { p_action: businessRoute.action, p_case_id: 'caseId' in businessRoute ? businessRoute.caseId : null, p_version_id: 'versionId' in businessRoute ? businessRoute.versionId : null, p_payload: payload }
      const response = await requestFetch(`${env.url}/rest/v1/rpc/${knowledge ? 'knowledge_api' : workspace ? 'workspace_api' : 'console_api'}`, {
        method: 'POST',
        headers: { apikey: env.publicKey, Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(rpcBody),
        signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) {
        const error = await response.json() as { code?: string; message?: string }
        const status = /^PT(401|403|404|409|422|429)$/.test(error.code ?? '') ? Number(error.code?.slice(2)) : 503
        return json({ detail: status === 503 ? 'Données internes indisponibles.' : error.message, request_id: requestId }, status)
      }
      const data = await response.json()
      return json(data, ['create', 'draft', 'test', 'prepare_release', 'run_experiment', 'evaluate'].includes(businessRoute.action) || (businessRoute.action === 'save_item' && request.method === 'POST') ? 201 : 200)
    } catch (error) {
      if (error instanceof KnowledgeError) return json({ detail: error.message, request_id: requestId }, error.status)
      return json({ detail: 'Service temporairement indisponible.', request_id: requestId }, 503)
    }
  }
}
