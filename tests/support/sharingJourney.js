import { expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createShareServer } from '../../scripts/share-server.mjs';
import { blockExternalRequests, readStoredWorkspace } from './documentJourney.js';
import { ALLOWED_BLOCKED } from './wysiwygInsert.js';

const localSource = p => p.getByRole('textbox', { name: 'LaTeX source' });
const sharedSource = p => p.getByRole('textbox', { name: 'Shared source' });
const status = (p, text) => p.getByRole('status').filter({ hasText: text });

export async function withService(baseURL, run) {
  const directory = await mkdtemp(join(tmpdir(), 'texure-sharing-e2e-'));
  const service = createShareServer({ directory, origin: new URL(baseURL).origin });
  try {
    service.listen(0, '127.0.0.1');
    await once(service, 'listening');
    await run('http://127.0.0.1:' + service.address().port);
  } finally {
    const closed = once(service, 'close');
    service.close();
    service.closeAllConnections();
    await closed;
    await rm(directory, { recursive: true, force: true });
  }
}

// Every participant can reach only this test's app subpath and its disposable loopback relay.
export async function observe(page, context, baseURL, service) {
  const blocked = await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
  const network = { calls: [], blocked, relayOffline: false };
  await context.route(service + '/**', route => {
    network.calls.push(route.request().method());
    return network.relayOffline ? route.abort('internetdisconnected') : route.continue();
  });
  return network;
}

export async function share(page, trigger, action, service, { calls, blocked }, baseURL) {
  await page.getByRole('button', { name: trigger, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share project' });
  await dialog.getByRole('textbox', { name: 'Sharing service URL' }).fill(service);
  expect(calls).toEqual([]);
  expect(blocked.filter(url => !ALLOWED_BLOCKED.has(url))).toEqual([]);
  await dialog.getByRole('button', { name: action }).click();
  const output = dialog.getByRole('textbox', { name: 'Share link' });
  await expect(output).toHaveValue(/^https?:\/\//);
  const link = new URL(await output.inputValue());
  expect(link.origin).toBe(new URL(baseURL).origin);
  expect(link.pathname).toBe(new URL(baseURL).pathname);
  expect(calls).toContain('POST');
  return link.href;
}

export async function enter(page, link, action, { calls, blocked }) {
  const previous = calls.length;
  await page.goto(link);
  const consent = page.getByRole('button', { name: action });
  await expect(consent).toBeVisible();
  expect(calls).toHaveLength(previous);
  expect(blocked.filter(url => !ALLOWED_BLOCKED.has(url))).toEqual([]);
  await consent.click();
}

async function typeAt(page, side, text) {
  const field = sharedSource(page);
  await field.evaluate((el, side) => {
    el.focus();
    const at = side === 'start' ? 0 : el.value.length;
    el.setSelectionRange(at, at);
  }, side);
  await page.keyboard.insertText(text);
}

export function sharingJourneys(test) {
  test('explicit project sharing creates an immutable snapshot with nested paths and original asset bytes', async ({ page, context, browser, baseURL }, info) => {
    await withService(baseURL, async service => {
      const ownerNetwork = await observe(page, context, baseURL, service);
      const peer = await browser.newContext({ serviceWorkers: 'block' });
      try {
        const reader = await peer.newPage();
        const readerNetwork = await observe(reader, peer, baseURL, service);
        await reader.goto(new URL('?mode=document', baseURL).href);
        await localSource(reader).fill('Reader private draft');
        await expect(reader.getByText('Autosaved on this browser')).toBeVisible();
        const privateDraft = await readStoredWorkspace(reader, baseURL);

        const projectURL = new URL(baseURL);
        projectURL.searchParams.set('mode', 'project');
        await page.goto(projectURL.href);
        const folder = info.outputPath('Review');
        await Promise.all(['chapters', 'assets'].map(part => mkdir(join(folder, part), { recursive: true })));
        const entries = {
          'main.tex': Buffer.from('\\documentclass{article}\n\\begin{document}\n\\input{chapters/notes}\n\\end{document}'),
          'chapters/notes.tex': Buffer.from('% Review notes\r\nCafé\r\n'),
          'assets/measurements.bin': Buffer.from([0, 255, 0x80, 1, 2, 7, 8, 13, 10]),
        };
        await Promise.all(Object.entries(entries).map(([path, bytes]) => writeFile(join(folder, path), bytes)));
        await page.getByLabel('Import project folder').setInputFiles(folder);
        await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
        const link = await share(page, 'Share project', 'Create snapshot', service, ownerNetwork, baseURL);
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'chapters/notes.tex', exact: true }).click();
        await localSource(page).fill('Changes after publication');

        await enter(reader, link, 'Open snapshot', readerNetwork);
        await expect(status(reader, 'Read-only snapshot')).toBeVisible();
        await reader.getByRole('combobox', { name: 'Project file' }).selectOption('chapters/notes.tex');
        await expect(sharedSource(reader)).toHaveValue('% Review notes\nCafé\n');
        await expect(sharedSource(reader)).not.toBeEditable();

        const pending = reader.waitForEvent('download');
        await reader.getByRole('button', { name: 'Download project' }).click();
        const archive = info.outputPath('snapshot.zip');
        await (await pending).saveAs(archive);
        const files = JSON.parse(execFileSync('python3', ['-c',
          'import base64,json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({n:base64.b64encode(z.read(n)).decode() for n in z.namelist()}))',
          archive], { encoding: 'utf8' }));
        expect(files).toEqual(Object.fromEntries(Object.entries(entries).map(([name, bytes]) => [name, bytes.toString('base64')])));
        expect(readerNetwork.calls).toContain('GET');
        expect(readerNetwork.calls).not.toContain('POST');
        await reader.goto(new URL('?mode=document', baseURL).href);
        await expect(localSource(reader)).toHaveValue('Reader private draft');
        expect(await readStoredWorkspace(reader, baseURL)).toEqual(privateDraft);
      } finally { await peer.close(); }
    });
  });

  test('independent live editors merge disconnected edits, undo only their own change and recover on reload', async ({ page, context, browser, baseURL }, info) => {
    test.setTimeout(90_000);
    await withService(baseURL, async service => {
      const ownerNetwork = await observe(page, context, baseURL, service);
      const peer = await browser.newContext({ serviceWorkers: 'block' });
      try {
        const guest = await peer.newPage();
        const guestNetwork = await observe(guest, peer, baseURL, service);
        await page.goto(new URL('?mode=document', baseURL).href);
        await localSource(page).fill('Middle');
        await expect(page.getByText('Autosaved on this browser')).toBeVisible();
        const ownerDraft = await readStoredWorkspace(page, baseURL);
        const link = await share(page, 'Share document', 'Create live room', service, ownerNetwork, baseURL);
        await enter(page, link, 'Join live room', ownerNetwork);
        await enter(guest, link, 'Join live room', guestNetwork);
        for (const p of [page, guest]) {
          await expect(status(p, 'Synced')).toBeVisible();
          await expect(sharedSource(p)).toHaveValue('Middle');
        }
        await typeAt(page, 'end', ' online');
        await expect(sharedSource(guest)).toHaveValue('Middle online', { timeout: 12_000 });
        await Promise.all([context.setOffline(true), peer.setOffline(true)]);
        await Promise.all([typeAt(page, 'start', 'Alice | '), typeAt(guest, 'end', ' | Bob')]);
        await expect(sharedSource(page)).toHaveValue('Alice | Middle online');
        await expect(sharedSource(guest)).toHaveValue('Middle online | Bob');
        for (const p of [page, guest]) await expect(status(p, 'Offline')).toBeVisible({ timeout: 12_000 });
        await context.setOffline(false);
        await expect(status(page, 'Synced')).toBeVisible({ timeout: 12_000 });
        await peer.setOffline(false);
        const converged = 'Alice | Middle online | Bob';
        for (const p of [page, guest]) await expect(sharedSource(p)).toHaveValue(converged, { timeout: 12_000 });
        await sharedSource(guest).press('ControlOrMeta+z');
        for (const p of [guest, page]) await expect(sharedSource(p)).toHaveValue('Alice | Middle online', { timeout: 12_000 });
        await sharedSource(guest).press('ControlOrMeta+Shift+z');
        await expect(sharedSource(page)).toHaveValue(converged, { timeout: 12_000 });
        await page.screenshot({ path: info.outputPath('converged-room.png') });

        // The app can reload while the relay is unreachable. Recover an unsent edit from this browser's cache.
        guestNetwork.relayOffline = true;
        await typeAt(guest, 'end', ' (unsent)');
        await expect(status(guest, 'Offline')).toBeVisible({ timeout: 12_000 });
        await expect(sharedSource(page)).toHaveValue(converged);
        await guest.reload();
        const beforeJoin = guestNetwork.calls.length;
        const join = guest.getByRole('button', { name: 'Join live room' });
        await expect(join).toBeVisible();
        expect(guestNetwork.calls).toHaveLength(beforeJoin);
        await join.click();
        await expect(sharedSource(guest)).toHaveValue(converged + ' (unsent)');
        await expect(status(guest, 'Offline')).toBeVisible();
        guestNetwork.relayOffline = false;
        await expect(sharedSource(page)).toHaveValue(converged + ' (unsent)', { timeout: 12_000 });
        await expect(status(guest, 'Synced')).toBeVisible();
        await page.goto(new URL('?mode=document', baseURL).href);
        await expect(localSource(page)).toHaveValue('Middle');
        expect(await readStoredWorkspace(page, baseURL)).toEqual(ownerDraft);
      } finally { await peer.close(); }
    });
  });
}
