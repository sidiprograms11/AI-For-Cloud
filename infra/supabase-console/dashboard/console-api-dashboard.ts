// Généré depuis supabase/functions/console-api par infra/prepare_console_dashboard.py.
// Coller dans index.ts de la fonction EXISTANTE console-api, puis Deploy updates.
// Conserver la vérification JWT activée. Aucune clé à ajouter ici.

const workspaceUuid = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'

export function resolveWorkspaceRoute(method: string, path: string) {
  if (method === 'GET' && path === '/internal/workspace') return { action: 'overview' }
  if (method === 'POST' && path === '/internal/workspace/search') return { action: 'search_sources' }
  if (method === 'POST' && path === '/internal/workspace/items') return { action: 'save_item' }
  if (method === 'POST' && path === '/internal/workspace/releases') return { action: 'prepare_release' }
  const item = path.match(new RegExp(`^/internal/workspace/items/(${workspaceUuid})(?:/(review|archive))?$`))
  if (item) {
    if (!item[2] && method === 'GET') return { action: 'get_item', resourceId: item[1] }
    if (!item[2] && method === 'PATCH') return { action: 'save_item', resourceId: item[1] }
    if (item[2] && method === 'POST') return { action: `${item[2]}_item`, resourceId: item[1] }
  }
  const release = path.match(new RegExp(`^/internal/workspace/releases/(${workspaceUuid})(?:/(tests|approve|activate|rollback))?$`))
  if (release) {
    if (!release[2] && method === 'GET') return { action: 'get_release', resourceId: release[1] }
    if (release[2] && method === 'POST') return { action: release[2] === 'tests' ? 'run_experiment' : `${release[2]}_release`, resourceId: release[1] }
  }
  const experiment = path.match(new RegExp(`^/internal/workspace/experiments/(${workspaceUuid})(/evaluations)?$`))
  if (experiment) {
    if (!experiment[2] && method === 'GET') return { action: 'get_experiment', resourceId: experiment[1] }
    if (experiment[2] && method === 'POST') return { action: 'evaluate', resourceId: experiment[1] }
  }
  return null
}

export type KnowledgeEnvironment = { url: string; publicKey: string; storageKey?: string }
export type FileRecord = { id: string; bucket: string; path: string; filename: string; mime_type: string; byte_size: number; sha256: string; state: string; verified_at: string }
export class KnowledgeError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}
const fileUuid = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const maxFileBytes = 5 * 1024 * 1024
export function resolveFileRoute(method: string, path: string) {
  if (method === 'POST' && path === '/internal/workspace/files') return { fileAction: 'upload' }
  const file = path.match(new RegExp(`^/internal/workspace/files/(${fileUuid})/download$`))
  if (file && method === 'GET') return { fileAction: 'download', resourceId: file[1] }
  const item = path.match(new RegExp(`^/internal/workspace/items/(${fileUuid})/verify$`))
  if (item && method === 'POST') return { fileAction: 'verify', resourceId: item[1] }
  return null
}
export async function boundedBytes(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Uint8Array> {
  if (!body) return new Uint8Array()
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) { await reader.cancel(); throw new KnowledgeError(413, 'Fichier trop volumineux.') }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return bytes
}
export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
export function knowledgeServices(env: KnowledgeEnvironment, auth: string, requestFetch: typeof fetch) {
  const rpc = async (action: string, id: string | null = null, payload: unknown = {}, privileged = false) => {
    const key = privileged ? env.storageKey : env.publicKey
    if (!key) throw new KnowledgeError(503, 'Stockage des originaux non configuré côté serveur.')
    const response = await requestFetch(`${env.url}/rest/v1/rpc/knowledge_api`, {
      method: 'POST', headers: { apikey: key, Authorization: privileged ? `Bearer ${key}` : auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_action: action, p_id: id, p_payload: payload }), signal: AbortSignal.timeout(20000),
    })
    if (!response.ok) {
      const error = await response.json() as { code?: string; message?: string }
      const status = /^PT(401|403|404|409|422|429)$/.test(error.code ?? '') ? Number(error.code?.slice(2)) : 503
      throw new KnowledgeError(status, status === 503 ? 'Sauvegarde des connaissances indisponible.' : error.message ?? 'Opération refusée.')
    }
    return response.json()
  }
  const storage = async (file: FileRecord, method: 'GET' | 'POST', body?: Uint8Array) => {
    if (!env.storageKey) throw new KnowledgeError(503, 'Stockage des originaux non configuré côté serveur.')
    if (file.bucket !== 'knowledge-sources' || !/^workspace\/[0-9a-f-]{36}\/original\.(txt|md|pdf)$/.test(file.path)) {
      throw new KnowledgeError(503, 'Référence du fichier incohérente.')
    }
    return requestFetch(`${env.url}/storage/v1/object/${file.bucket}/${file.path}`, {
      method, headers: { apikey: env.storageKey, Authorization: `Bearer ${env.storageKey}`,
        'Content-Type': file.mime_type, 'Cache-Control': 'no-store', 'x-upsert': 'false' },
      ...(body ? { body: body as BodyInit } : {}), signal: AbortSignal.timeout(30000),
    })
  }
  const inspect = async (file: FileRecord) => {
    const response = await storage(file, 'GET')
    if (!response.ok) {
      if (response.status !== 404 && response.status !== 400) throw new KnowledgeError(503, 'Lecture de l’original indisponible.')
      const result = await rpc('record_check', file.id, { missing: true }, true)
      return { file: result as FileRecord, bytes: null, ok: false }
    }
    const bytes = await boundedBytes(response.body, maxFileBytes)
    const hash = await sha256(bytes)
    const result = await rpc('record_check', file.id, { sha256: hash, byte_size: bytes.byteLength }, true)
    return { file: result as FileRecord, bytes, ok: hash === file.sha256 && bytes.byteLength === file.byte_size }
  }
  return { rpc, storage, inspect }
}
export async function handleFileRoute(
  route: { fileAction: string; resourceId?: string }, request: Request,
  services: ReturnType<typeof knowledgeServices>, headers: Headers,
) {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })
  if (route.fileAction === 'upload') {
    // Refus du non-membre avant même de lire les octets du fichier.
    await services.rpc('overview')
    let filename: string
    try { filename = decodeURIComponent(request.headers.get('x-file-name') ?? '') }
    catch { throw new KnowledgeError(422, 'Nom de fichier invalide.') }
    const extension = filename.split('.').pop()?.toLowerCase()
    if (!filename || filename.length > 200 || /[\x00-\x1f/\\]/.test(filename) || !['txt', 'md', 'pdf'].includes(extension ?? '')) {
      throw new KnowledgeError(422, 'Formats acceptés : .txt, .md et .pdf.')
    }
    const limit = extension === 'pdf' ? maxFileBytes : 102400
    if (Number(request.headers.get('content-length')) > limit) throw new KnowledgeError(413, 'Fichier trop volumineux.')
    const bytes = await boundedBytes(request.body, limit)
    if (!bytes.length) throw new KnowledgeError(422, 'Fichier vide.')
    if (extension === 'pdf') {
      if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw new KnowledgeError(422, 'Le fichier ne contient pas un PDF reconnu.')
    } else {
      try { new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
      catch { throw new KnowledgeError(422, 'Le fichier doit contenir du texte UTF-8.') }
    }
    const file = await services.rpc('reserve_file', null, { filename, byte_size: bytes.length, sha256: await sha256(bytes) }) as FileRecord
    const upload = await services.storage(file, 'POST', bytes)
    if (!upload.ok) throw new KnowledgeError(503, 'Envoi de l’original interrompu. La fiche n’a pas été confirmée.')
    const verified = await services.inspect(file)
    if (!verified.ok) throw new KnowledgeError(503, 'L’original n’a pas passé le contrôle d’intégrité.')
    return json(verified.file, 201)
  }
  if (route.fileAction === 'download') {
    const file = await services.rpc('get_file', route.resourceId) as FileRecord
    const verified = await services.inspect(file)
    if (!verified.ok || !verified.bytes) throw new KnowledgeError(409, 'Original absent ou altéré ; téléchargement refusé.')
    const downloadHeaders = new Headers(headers)
    downloadHeaders.set('Content-Type', file.mime_type)
    downloadHeaders.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`)
    downloadHeaders.set('X-Content-Type-Options', 'nosniff')
    return new Response(verified.bytes as BodyInit, { status: 200, headers: downloadHeaders })
  }
  const item = await services.rpc('inspect_item', route.resourceId)
  const attachment = item.attachment ? await services.inspect(item.attachment) : null
  return json({ item_id: item.id, revision: item.revision, text_sha256: item.content_sha256,
    text_characters: item.content.length, text_verified: item.history_matches,
    file_expected: !!item.metadata.imported_filename, attachment: attachment?.file ?? null,
    file_verified: attachment?.ok ?? null,
    verified: item.history_matches && (attachment ? attachment.ok : !item.metadata.imported_filename),
    checked_at: new Date().toISOString(),
  })
}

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

const namedKeys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}')
const publicKey = namedKeys.default || Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY') || ''

Deno.serve(createHandler({
  url: Deno.env.get('SUPABASE_URL') || '',
  publicKey,
  storageKey: JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
  allowedOrigins: (Deno.env.get('CONSOLE_ALLOWED_ORIGINS') || 'https://ai-kora.cloud,https://www.ai-kora.cloud,https://kora-ai-for-cloud-prototype.sidigano8.chatgpt.site,http://127.0.0.1:5173,http://localhost:5173').split(',').map((value) => value.trim()).filter(Boolean),
}))
