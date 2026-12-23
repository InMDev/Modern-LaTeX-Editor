// Drags files and folders of this computer onto an element, as the desktop does. Chromium only.
export async function dragFiles(page, paths, target, { drop = true } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const box = await target.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', ...(drop ? ['drop'] : [])]) await cdp.send('Input.dispatchDragEvent', { type, x, y, data });
  return () => cdp.send('Input.dispatchDragEvent', { type: 'dragCancel', x, y, data });
}
