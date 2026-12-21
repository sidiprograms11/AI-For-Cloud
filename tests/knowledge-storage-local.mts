// Test réel, borné à la pile locale. Identifiants reçus uniquement sur stdin.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { createHandler } from '../supabase/functions/console-api/handler.ts'

let raw = ''
for await (const chunk of process.stdin) raw += chunk
const config = JSON.parse(raw.replace(/^\uFEFF/, ''))
assert.equal(config.url, 'http://127.0.0.1:54321', 'Supabase local uniquement')
if (config.apiBase) assert.match(config.apiBase, /^http:\/\/127\.0\.0\.1:8001\/api\/v1$/)
const users: { id: string; email: string; token?: string }[] = []
const password = randomBytes(24).toString('base64url')
const tag = randomUUID().slice(0, 8)
const adminHeaders = { apikey: config.secret, Authorization: `Bearer ${config.secret}`, 'Content-Type': 'application/json' }
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const handler = createHandler({ url: config.url, publicKey: config.public, storageKey: config.secret, allowedOrigins: ['http://127.0.0.1:5173'] })

async function admin(path: string, method = 'GET', body?: unknown, expected = 200) {
  const response = await fetch(config.url + path, { method, headers: adminHeaders, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const text = await response.text()
  assert.equal(response.status, expected, `${method} ${path}: ${text.slice(0, 350)}`)
  return text ? JSON.parse(text) : null
}
async function request(actor: typeof users[number] | null, path = '', method = 'GET', body?: unknown, filename?: string) {
  const headers = { ...(actor?.token ? { Authorization: `Bearer ${actor.token}` } : {}), apikey: config.public, 'Content-Type': filename ? 'application/octet-stream' : 'application/json', ...(filename ? { 'X-File-Name': encodeURIComponent(filename) } : {}) }
  const init = { method, headers, ...(body === undefined ? {} : { body: filename ? body as Buffer : JSON.stringify(body) }) }
  return config.apiBase ? fetch(config.apiBase + '/internal/workspace' + path, init) : handler(new Request('http://localhost/console-api/internal/workspace' + path, init))
}
async function api(actor: typeof users[number] | null, path = '', method = 'GET', body?: unknown, expected = 200, filename?: string) {
  const response = await request(actor, path, method, body, filename)
  const text = await response.text()
  assert.equal(response.status, expected, `${method} ${path}: ${text.slice(0, 500)}`)
  return text ? JSON.parse(text) : null
}
const fields = (content: string, extra = {}) => ({ kind: 'source', provider: 'multi', title: `Fixture stockage ${tag}`, content, url: '', metadata: { origin: 'notes', family: 'Fixture de vérification, aucune information cloud réelle' }, ...extra })
try {
  for (const role of ['publisher', 'member', null]) {
    const user = await admin('/auth/v1/admin/users', 'POST', { email: `storage-${tag}-${users.length}@example.test`, password, email_confirm: true })
    users.push(user)
    if (role) await admin('/rest/v1/internal_members', 'POST', { user_id: user.id, role }, 201)
    const login = await fetch(config.url + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: config.public, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: user.email, password }) })
    assert.equal(login.status, 200); user.token = (await login.json()).access_token
  }
  const [author, member, outsider] = users
  const bytes = Buffer.from('Fixture locale : texte UTF-8, accents éà et caractères 🌥.\r\nOriginal exact avec fin de ligne.\r\n')
  await api(null, '/files', 'POST', bytes, 401, 'connaissances.md')
  await api(outsider, '/files', 'POST', bytes, 403, 'connaissances.md')
  await api(author, '/files', 'POST', Buffer.from('faux pdf'), 422, 'source.pdf')
  await api(author, '/files', 'POST', Buffer.from([255, 254]), 422, 'source.txt')
  await api(author, '/files', 'POST', Buffer.alloc(102401, 65), 413, 'source.txt')
  const file = await api(author, '/files', 'POST', bytes, 201, 'connaissances éà.md')
  assert.equal(file.state, 'stored'); assert.equal(file.sha256, hash(bytes)); assert.equal(file.byte_size, bytes.length)
  await api(member, `/files/${file.id}/download`, 'GET', undefined, 403)
  const source = await api(author, '/items', 'POST', fields(bytes.toString().trim(), { file_id: file.id }), 201)
  assert.equal(source.attachment.id, file.id)
  const reloaded = await api(member, `/items/${source.id}`)
  assert.equal(reloaded.content, bytes.toString().trim())
  assert.equal(reloaded.metadata.family, fields('').metadata.family)
  assert.equal(reloaded.history_matches, true)
  assert.equal(reloaded.content_sha256, hash(reloaded.content))
  let check = await api(member, `/items/${source.id}/verify`, 'POST')
  assert.equal(check.verified, true); assert.equal(check.file_verified, true)
  const download = await request(member, `/files/${file.id}/download`)
  assert.equal(download.status, 200); assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes)
  assert.match(download.headers.get('content-disposition')!, /attachment/)
  assert.equal((await api(author)).items.find((entry: { id: string }) => entry.id === source.id).attachment.id, file.id)
  console.log('OK — original exact, texte, métadonnées, historique, partage interne et téléchargement')

  const updated = await api(member, `/items/${source.id}`, 'PATCH', fields('Fixture : texte corrigé après lecture.', { expected_revision: 1 }))
  assert.equal(updated.revision, 2); assert.equal(updated.attachment.id, file.id)
  assert.equal(updated.history.length, 2)
  await api(author, `/items/${source.id}`, 'PATCH', fields('Conflit de révision volontaire.', { expected_revision: 1 }), 409)
  const retryFile = await api(author, '/files', 'POST', bytes, 201, 'reprise.md')
  await api(author, `/items/${source.id}`, 'PATCH', fields('Conflit avec un nouvel original conservé.', { expected_revision: 1, file_id: retryFile.id }), 409)
  assert.equal((await request(author, `/files/${retryFile.id}/download`)).status, 200)
  assert.equal((await api(author, `/items/${source.id}`)).attachment.id, file.id)
  const plain = await api(author, '/items', 'POST', fields('Fixture : texte saisi sans fichier.'), 201)
  assert.equal((await api(author, `/items/${plain.id}/verify`, 'POST')).verified, true)
  const legacy = await api(author, '/items', 'POST', fields('Fixture : ancien texte sans original.', { metadata: { origin: 'notes', imported_filename: 'ancien.md' } }), 201)
  assert.equal((await api(author, `/items/${legacy.id}/verify`, 'POST')).verified, false)
  const pdfBytes = Buffer.from('%PDF-1.4\n% Fixture de transport, sans contenu cloud\n%%EOF')
  const pdf = await api(author, '/files', 'POST', pdfBytes, 201, 'document.pdf')
  const pdfItem = await api(author, '/items', 'POST', fields('Passages saisis explicitement pour cette fixture PDF.', { file_id: pdf.id }), 201)
  assert.equal((await api(author, `/items/${pdfItem.id}/verify`, 'POST')).verified, true)
  console.log('OK — révisions, conflits, texte seul, ancien import signalé et original PDF')

  const userHeaders = { apikey: config.public, Authorization: `Bearer ${author.token}`, 'Content-Type': 'application/json' }
  for (const table of ['workspace_files', 'workspace_item_files']) {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      const filter = method === 'POST' ? '' : `?${table === 'workspace_files' ? 'id' : 'file_id'}=eq.${file.id}`
      const response = await fetch(`${config.url}/rest/v1/${table}${filter}`, { method, headers: userHeaders, ...(['POST', 'PATCH'].includes(method) ? { body: '{}' } : {}) })
      assert.equal(response.status, 403, `${method} ${table}`)
    }
  }
  const fakeCheck = await fetch(config.url + '/rest/v1/rpc/knowledge_api', { method: 'POST', headers: userHeaders, body: JSON.stringify({ p_action: 'record_check', p_id: file.id, p_payload: { sha256: file.sha256, byte_size: file.byte_size } }) })
  assert.equal(fakeCheck.status, 403)
  const objectUrl = `${config.url}/storage/v1/object/knowledge-sources/${file.path}`
  assert.notEqual((await fetch(objectUrl, { headers: userHeaders })).status, 200)
  for (const method of ['POST', 'PUT']) {
    const response = await fetch(objectUrl + (method === 'POST' ? '-forbidden' : ''), { method, headers: { ...userHeaders, 'Content-Type': 'text/markdown' }, body: 'interdit' })
    assert(response.status >= 400, `${method} Storage doit être refusé`)
  }
  await fetch(config.url + '/storage/v1/object/knowledge-sources', { method: 'DELETE', headers: userHeaders, body: JSON.stringify({ prefixes: [file.path] }) })
  assert.equal((await api(author, `/items/${source.id}/verify`, 'POST')).verified, true)
  const audit = await admin(`/rest/v1/knowledge_storage_audit?id=eq.${source.id}`)
  assert.equal(audit[0].object_present, true); assert.equal(audit[0].file_sha256, hash(bytes))
  console.log('OK — CRUD direct et faux contrôle refusés, Storage privé, vue d’audit cohérente')

  // Altération volontaire de la seule fixture, puis remise en état et suppression.
  let tampered = await fetch(objectUrl, { method: 'POST', headers: { ...adminHeaders, 'Content-Type': 'text/markdown', 'x-upsert': 'true' }, body: 'Fixture altérée' })
  assert.equal(tampered.status, 200)
  check = await api(author, `/items/${source.id}/verify`, 'POST')
  assert.equal(check.verified, false); assert.equal(check.attachment.state, 'corrupted')
  await api(author, `/files/${file.id}/download`, 'GET', undefined, 409)
  tampered = await fetch(objectUrl, { method: 'POST', headers: { ...adminHeaders, 'Content-Type': 'text/markdown', 'x-upsert': 'true' }, body: bytes })
  assert.equal(tampered.status, 200)
  assert.equal((await api(author, `/items/${source.id}/verify`, 'POST')).verified, true)
  await admin(`/rest/v1/workspace_items?id=eq.${source.id}`, 'PATCH', { content: 'Altération de la fixture sans révision.' }, 204)
  assert.equal((await api(author, `/items/${source.id}/verify`, 'POST')).text_verified, false)
  await admin(`/rest/v1/workspace_items?id=eq.${source.id}`, 'PATCH', { content: updated.content }, 204)
  await admin('/storage/v1/object/knowledge-sources', 'DELETE', { prefixes: [file.path] })
  assert.equal((await api(author, `/items/${source.id}/verify`, 'POST')).attachment.state, 'missing')
  console.log('OK — altération du fichier, altération du texte et original manquant détectés')

  if (process.env.STORAGE_BROWSER_TEST === '1') {
    const { runStorageBrowserChecks } = await import('./knowledge-storage-ui.mjs')
    await runStorageBrowserChecks({ author, password, bytes })
    console.log('OK — Chrome : import, sauvegarde, rechargement, vérification, original exact, mobile')
  }
  console.log(`SUCCÈS — ${config.apiBase ? 'FastAPI' : 'Edge handler'} + PostgreSQL/Auth/Storage locaux réels`)
} finally {
  if (users.length) {
    const ids = users.map(user => user.id).join(',')
    const files = await admin(`/rest/v1/workspace_files?created_by=in.(${ids})&select=path`)
    if (files.length) await admin('/storage/v1/object/knowledge-sources', 'DELETE', { prefixes: files.map((file: { path: string }) => file.path) })
    for (const [table, column] of [['workspace_item_files', 'created_by'], ['workspace_files', 'created_by'], ['workspace_events', 'actor_id'], ['workspace_item_history', 'author_id'], ['workspace_items', 'created_by']]) {
      await admin(`/rest/v1/${table}?${column}=in.(${ids})`, 'DELETE', undefined, 204)
    }
    for (const user of users) await admin(`/auth/v1/admin/users/${user.id}`, 'DELETE')
  }
}
