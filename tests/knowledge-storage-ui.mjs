import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

export async function runStorageBrowserChecks({ author, password, bytes }) {
  const { chromium } = await import(pathToFileURL(join(tmpdir(), 'kora-browser-qa/node_modules/playwright-core/index.mjs')).href)
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
    const errors = []; page.on('pageerror', error => errors.push(error.message))
    const title = `Fixture navigateur stockage ${author.id.slice(0, 8)}`
    await page.goto('http://127.0.0.1:5173/#/console')
    await page.getByLabel('Adresse e-mail', { exact: true }).fill(author.email)
    await page.getByLabel('Mot de passe', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click()
    await page.getByRole('heading', { name: 'Bibliothèque CLOUD', exact: true }).waitFor()
    await page.getByRole('button', { name: /Ajouter une fiche cloud/ }).click()
    let dialog = page.getByRole('dialog')
    await dialog.getByLabel('Titre', { exact: true }).fill(title)
    await dialog.getByLabel(/Joindre un original/).setInputFiles({ name: 'fixture-navigateur.md', mimeType: 'text/markdown', buffer: bytes })
    await dialog.getByRole('button', { name: 'Enregistrer le brouillon', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByText(/Sauvegarde vérifiée · révision 1/).waitFor()
    await page.reload()
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    await page.locator('.contribution-card').filter({ hasText: title }).getByRole('button', { name: 'Lire / modifier' }).click()
    dialog = page.getByRole('dialog')
    assert.equal(await dialog.getByLabel(/^Contenu cloud/).inputValue(), bytes.toString().replace(/\r\n/g, '\n'))
    await dialog.getByRole('button', { name: 'Vérifier la sauvegarde', exact: true }).click()
    await dialog.getByText('Sauvegarde vérifiée', { exact: true }).waitFor()
    const pendingDownload = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Télécharger l’original' }).click()
    const download = await pendingDownload
    assert.deepEqual(await readFile(await download.path()), bytes)
    assert.equal(download.suggestedFilename(), 'fixture-navigateur.md')
    await dialog.getByRole('button', { name: 'Vérifier la sauvegarde', exact: true }).waitFor({ state: 'visible' })
    await page.waitForFunction(() => !document.querySelector('.storage-editor-fields')?.disabled)
    await mkdir('.cache', { recursive: true })
    await page.screenshot({ path: '.cache/knowledge-storage-desktop.png', fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: '.cache/knowledge-storage-mobile.png', fullPage: true })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
}
