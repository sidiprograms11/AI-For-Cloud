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
