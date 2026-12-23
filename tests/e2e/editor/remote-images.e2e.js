import { test, expect } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { doc, editor, source, caretAfter, openInsertTab, insertButton, modal, rebuildVisual, literal } from '../../support/wysiwygInsert.js';

const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="#0a6"/></svg>';
const ONE = 'https://one.example/p.png';
const TWO = 'https://two.example/p.png';
const requests = new WeakMap();
const elsewhere = (page) => [...new Set(requests.get(page))];

test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await context.route(/^https?:\/\/[^/]*\.example\//, (route) => route.fulfill({ contentType: 'image/svg+xml', body: PICTURE }));
  requests.set(page, []);
  page.on('request', (request) => {
    const url = request.url();
    if (/^https?:/.test(url) && new URL(url).origin !== new URL(baseURL).origin) requests.get(page).push(url);
  });
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(editor(page)).toBeVisible();
});

const placeholder = (page, host) => editor(page).getByRole('button', { name: `Load image from ${host}`, exact: true });
const image = (page) => editor(page).locator('img');
const isLoaded = (page) => expect.poll(() => image(page).evaluate((img) => img.naturalWidth)).toBe(400);
const undo = (page) => page.keyboard.press('ControlOrMeta+z');
const redo = (page) => page.keyboard.press('ControlOrMeta+Shift+z');
// Long enough for a request that the page has caused to be reported.
const settle = (page) => page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
const nothingRequested = async (page) => {
  await settle(page);
  expect(elsewhere(page)).toEqual([]);
};
const paste = (page, html) => editor(page).evaluate((root, value) => {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/html', value);
  root.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
}, html);
const drag = async (page, from, to) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // Chromium starts to drag selected text only after the button has been down for a moment.
  await page.waitForTimeout(400);
  await page.mouse.move(from.x + 20, from.y + 12, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
};
const middleOf = (page, text) => editor(page).evaluate((root, value) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const at = walker.currentNode.data.indexOf(value);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(walker.currentNode, at);
    range.setEnd(walker.currentNode, at + value.length);
    const box = range.getBoundingClientRect();
    return { x: box.right - 1, y: box.top + box.height / 2 };
  }
  throw new Error(`Text not found: ${value}`);
}, text);

test('typing and reopening a document with images on other servers requests none of them', async ({ page }) => {
  const text = doc(`One \\includegraphics{${ONE}} two \\includegraphics[width=2cm]{//two.example/p.png}`);
  await source(page).fill(text);
  await expect(placeholder(page, 'one.example')).toBeVisible();
  await expect(placeholder(page, 'two.example')).toBeVisible();
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await page.reload();
  await expect(source(page)).toHaveValue(text);
  await expect(placeholder(page, 'one.example')).toBeVisible();
  await caretAfter(page, 'One ');
  await page.keyboard.type('more ');
  await expect(source(page)).toHaveValue(literal(`One more \\includegraphics{${ONE}} two \\includegraphics[width=2cm]{//two.example/p.png}`));
  await nothingRequested(page);
});

test('the keyboard loads one of two images, and a new visit asks again', async ({ page }) => {
  const text = doc(`Alpha \\includegraphics[angle=90, width=0.30\\linewidth]{${ONE}} omega \\includegraphics{${TWO}}`);
  await source(page).fill(text);
  await placeholder(page, 'two.example').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(placeholder(page, 'one.example')).toBeFocused();
  await nothingRequested(page);
  await page.keyboard.press('Enter');
  await isLoaded(page);
  await expect(placeholder(page, 'one.example')).toHaveCount(0);
  await expect(placeholder(page, 'two.example')).toBeVisible();
  await expect(source(page)).toHaveValue(text);
  await expect(image(page)).toHaveCSS('transform', /^matrix\(0, 1, -1, 0,|e-17, 1, -1/);
  await expect(page.getByRole('button', { name: 'Redo' }).first()).toBeDisabled();
  await page.keyboard.type('!');
  await expect(source(page)).toHaveValue(literal(`\\includegraphics[angle=90, width=0.30\\linewidth]{${ONE}}!`));
  await rebuildVisual(page);
  await isLoaded(page);
  await settle(page);
  expect(elsewhere(page)).toEqual([ONE]);
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await page.reload();
  await expect(placeholder(page, 'one.example')).toBeVisible();
});

test('undo and redo request nothing and keep a loaded image', async ({ page }) => {
  await source(page).fill(doc(`Alpha \\includegraphics{${ONE}} omega \\includegraphics{${TWO}}`));
  await caretAfter(page, 'Alpha');
  await page.keyboard.type(' first');
  await undo(page);
  await redo(page);
  await expect(source(page)).toHaveValue(/Alpha first/);
  await nothingRequested(page);
  await placeholder(page, 'one.example').click();
  await isLoaded(page);
  const loaded = await source(page).inputValue();
  await undo(page);
  await expect(source(page)).toHaveValue(/Alpha \\includegraphics/);
  await isLoaded(page);
  await redo(page);
  await expect(source(page)).toHaveValue(loaded);
  await isLoaded(page);
  await expect(placeholder(page, 'two.example')).toBeVisible();
  await settle(page);
  expect(elsewhere(page)).toEqual([ONE]);
});

test('pasted and dropped HTML waits for permission', async ({ page }) => {
  await source(page).fill(doc('Alpha omega\n\nTarget paragraph'));
  await caretAfter(page, 'Alpha');
  await paste(page, `<p style="background: url(${TWO})">Pasted <img src="${ONE}" srcset="${TWO} 2x"><picture><source srcset="${TWO}"><img src=" HTTPS:\\\\two.example/p.png"></picture><input type="image" src="${TWO}"></p>`);
  await expect(placeholder(page, 'one.example')).toBeVisible();
  await expect(placeholder(page, 'two.example')).toBeVisible();
  await expect(source(page)).toHaveValue(literal(`{${ONE}}`));
  await page.evaluate((src) => {
    const other = document.createElement('div');
    other.id = 'other-page';
    other.draggable = true;
    other.textContent = 'Other page';
    other.style.cssText = 'position:fixed;top:4px;left:300px;z-index:9999';
    other.addEventListener('dragstart', (event) => event.dataTransfer.setData('text/html', `<b>dropped</b> <img src="${src}">`));
    document.body.append(other);
  }, 'https://three.example/p.png');
  const from = await page.locator('#other-page').boundingBox();
  await drag(page, { x: from.x + 10, y: from.y + 8 }, await middleOf(page, 'Target'));
  await expect(placeholder(page, 'three.example')).toBeVisible();
  await expect(source(page)).toHaveValue(/Target?\s*\\textbf\{dropped\}/);
  await nothingRequested(page);
});

test('a placeholder can be moved by dragging or cutting its text, and deleted', async ({ page }) => {
  const picture = `\\includegraphics[width=2cm]{${ONE}}`;
  const text = doc(`Alpha ${picture} omega\n\nTarget paragraph`);
  await source(page).fill(text);
  const selectFirst = () => editor(page).evaluate((root) => {
    root.focus();
    window.getSelection().selectAllChildren(root.querySelector('p'));
  });
  await selectFirst();
  await drag(page, await middleOf(page, 'Alp'), await middleOf(page, 'Target'));
  await expect(source(page)).toHaveValue(new RegExp(`Targe?t?[\\s\\S]*Alpha ${literal(picture).source} omega[\\s\\S]*paragraph`));
  expect((await source(page).inputValue()).split(picture)).toHaveLength(2);
  await undo(page);
  await expect(source(page)).toHaveValue(text);

  await selectFirst();
  await page.keyboard.press('ControlOrMeta+x');
  await expect(source(page)).not.toHaveValue(/includegraphics/);
  await caretAfter(page, 'paragraph');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(source(page)).toHaveValue(new RegExp(`Target paragraph\\s*Alpha ${literal(picture).source} omega`));

  await source(page).fill(text);
  await editor(page).evaluate((root) => {
    root.focus();
    const button = root.querySelector('input').parentNode;
    window.getSelection().collapse(button.parentNode, Array.from(button.parentNode.childNodes).indexOf(button) + 1);
  });
  await page.keyboard.press('Backspace');
  await expect(placeholder(page, 'one.example')).toHaveCount(0);
  await expect(source(page)).not.toHaveValue(/includegraphics/);
  await undo(page);
  await expect(placeholder(page, 'one.example')).toBeVisible();
  await nothingRequested(page);
});

test('a loaded image can be resized, rotated, aligned, copied and deleted', async ({ page }) => {
  await source(page).fill(doc(`Alpha\n\n\\includegraphics[width=0.5\\linewidth]{${ONE}}\n\nOmega`));
  await placeholder(page, 'one.example').click();
  await isLoaded(page);
  await image(page).click();
  const corner = await page.getByTitle('Resize', { exact: true }).last().boundingBox();
  await drag(page, { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 }, { x: corner.x - 80, y: corner.y });
  await expect(source(page)).toHaveValue(/\[width=0\.[1-4]\d*\\linewidth\]\{https:\/\/one/);
  const handle = await page.getByTitle('Rotate', { exact: true }).boundingBox();
  await drag(page, { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, { x: handle.x + 90, y: handle.y + 60 });
  await expect(source(page)).toHaveValue(/\\linewidth,angle=[\d.]+\]\{https:\/\/one/);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const selectImage = () => image(page).evaluate((img) => {
    const at = Array.from(img.parentNode.childNodes).indexOf(img);
    img.closest('[contenteditable="true"]').focus();
    window.getSelection().setBaseAndExtent(img.parentNode, at, img.parentNode, at + 1);
  });
  await selectImage();
  await page.getByRole('button', { name: 'Align Center' }).click();
  await expect(source(page)).toHaveValue(/\\begin\{center\}\s*\\includegraphics\[[^\]]*angle=[^\]]*\]\{https:\/\/one[^}]*\}\s*\\end\{center\}/);
  await selectImage();
  await page.keyboard.press('ControlOrMeta+c');
  await caretAfter(page, 'Omega');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(image(page)).toHaveCount(2);
  await undo(page);
  await expect(image(page)).toHaveCount(1);
  await selectImage();
  await page.keyboard.press('Backspace');
  await expect(source(page)).not.toHaveValue(/includegraphics/);
  await undo(page);
  await isLoaded(page);
  await settle(page);
  expect(elsewhere(page)).toEqual([ONE]);
});

test('an address typed in the image dialog loads at once and only that one', async ({ page }) => {
  await source(page).fill(doc(`Alpha omega\n\n\\includegraphics{${TWO}}`));
  await caretAfter(page, 'Alpha');
  await openInsertTab(page);
  await insertButton(page, 'image').click();
  const dialog = modal(page, 'Insert Image');
  await dialog.getByPlaceholder('Paste image URL (https://...)').fill(ONE);
  await nothingRequested(page);
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  await isLoaded(page);
  await expect(source(page)).toHaveValue(literal(`\\includegraphics[width=\\linewidth]{${ONE}}`));
  await rebuildVisual(page);
  await isLoaded(page);
  await expect(placeholder(page, 'two.example')).toBeVisible();
  await settle(page);
  expect(elsewhere(page)).toEqual([ONE]);
});
