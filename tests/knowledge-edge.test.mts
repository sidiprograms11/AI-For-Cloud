import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHandler } from '../supabase/functions/console-api/handler.ts'
import { boundedBytes, resolveFileRoute } from '../supabase/functions/console-api/knowledge-files.ts'

const env = { url: 'http://127.0.0.1:54321', publicKey: 'public', storageKey: 'server-only', allowedOrigins: ['https://ai-kora.cloud'] }
const base = 'https://example.test/console-api/internal/workspace'
test('les routes fichiers refusent les chemins arbitraires', () => {
  assert.equal(resolveFileRoute('DELETE', '/internal/workspace/files'), null)
  assert.equal(resolveFileRoute('GET', '/internal/workspace/files/../../secret/download'), null)
})
test('le flux est borné même sans Content-Length', async () => {
  await assert.rejects(boundedBytes(new Response('123456').body, 5), { status: 413 })
})
test('le rôle interne est contrôlé avant toute écriture privilégiée', async () => {
  let calls = 0
  const handler = createHandler(env, (async (input, init) => {
    calls++
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer outsider')
    return String(input).endsWith('/auth/v1/user') ? Response.json({ id: 'outside' }) : Response.json({ code: 'PT403', message: 'Refus' }, { status: 403 })
  }) as typeof fetch)
  const result = await handler(new Request(base + '/files', { method: 'POST', headers: { authorization: 'Bearer outsider', 'X-File-Name': 'note.txt' }, body: 'contenu' }))
  assert.equal(result.status, 403); assert.equal(calls, 2)
  assert.equal((await result.text()).includes(env.storageKey), false)
})
test('un faux PDF est refusé avant réservation et stockage', async () => {
  let calls = 0
  const handler = createHandler(env, (async () => { calls++; return Response.json({}) }) as typeof fetch)
  const response = await handler(new Request(base + '/files', { method: 'POST', headers: { authorization: 'Bearer member', 'X-File-Name': 'note.pdf' }, body: 'ceci ne contient pas un PDF' }))
  assert.equal(response.status, 422); assert.equal(calls, 2)
})
