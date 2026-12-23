import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import BibliographyDialog from '../../src/features/bibliography/BibliographyDialog';

const main = { path: 'main.tex', content: 'Before\r\n\\cite{missing}\r\nAfter' };
const file = (path, content) => ({ path, content });
const button = name => screen.getByRole('button', { name, exact: true });
const click = name => fireEvent.click(button(name));
const input = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const onSelectRange = vi.fn();

function Harness({ files = [main], active = 'main.tex', failure }) {
  const [project, setProject] = useState({ files, name: 'Test', activePath: active, rootPath: 'main.tex' });
  async function applyProject(updater) {
    if (failure) throw new Error(failure);
    setProject(updater(project));
  }
  const [open, setOpen] = useState(false);
  return <><button onClick={() => setOpen(true)}>Bibliography</button>
    {open && <BibliographyDialog project={project} applyProject={applyProject} sourceRef={{ current: { selectionStart: 7, selectionEnd: 7 } }}
      onSelectRange={onSelectRange} onClose={() => setOpen(false)} />}</>;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

it('applies edits to the chosen database and searches through a paged library', async () => {
  render(<Harness files={[main, file('one.bib', Array.from({ length: 56 }, (_, i) => '@misc{k' + i + '}').join('\n')), file('two.bib', '')]} />);
  click('Bibliography');
  click('Show more (7)');
  expect(button('Edit k55')).toBeTruthy();
  input('Bibliography file', 'two.bib');
  input('Find citation', 'unknown');
  expect(screen.getByText('No matching entries.')).toBeTruthy();
  input('Find citation', 'missing');
  click('Add missing entry missing');
  input('Title', 'Archival evidence');
  input('Entry type', 'online');
  input('Author', 'Ada');
  input('Year', '1990');
  click('Save entry');
  await screen.findByText('Entry saved.');
  expect(screen.getByText('two.bib · 1 citation')).toBeTruthy();
  click('Edit missing');
  input('Citation key', 'k1');
  click('Save entry');
  expect((await screen.findByRole('alert')).textContent).toMatch(/already exists/);
  click('Cancel');
  input('Find citation', 'ada');
  click('Insert citation missing');
  await waitFor(() => expect(onSelectRange).toHaveBeenCalledWith({ start: 22, end: 22 }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('rejects invalid imports, offers recovery via export, and confirms deletion', async () => {
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:database');
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(<Harness active="one.bib" files={[main, file('one.bib', '@misc{missing,title={data}}')]} />);
  click('Bibliography');
  expect(button('Insert citation missing').disabled).toBe(true);
  click('Export .bib');
  expect(create).toHaveBeenCalledOnce();
  const importFile = screen.getByLabelText('Import bibliography file');
  const payload = text => ({ arrayBuffer: async () => new TextEncoder().encode(text).buffer });
  fireEvent.change(importFile, { target: { files: [payload('@misc{x}\n@book{missing}')] } });
  expect((await screen.findByRole('alert')).textContent).toContain('already exists');
  fireEvent.change(importFile, { target: { files: [payload('@manual{ok}')] } });
  await screen.findByText('Bibliography imported.');
  expect(button('Edit ok')).toBeTruthy();
  click('Delete missing');
  click('Cancel');
  click('Delete missing');
  click('Confirm deletion');
  await screen.findByText('Entry deleted.');
  expect(button('Add missing entry missing')).toBeTruthy();
  click('Add entry');
  click('Cancel');
  click('Close');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('shows a storage conflict, retains the draft and keeps malformed source exportable', async () => {
  const ui = render(<Harness failure="Another tab saved a newer project." />);
  click('Bibliography');
  click('Add entry');
  input('Citation key', 'keep-me');
  click('Save entry');
  expect((await screen.findByRole('alert')).textContent).toContain('Another tab');
  expect(screen.getByLabelText('Citation key').value).toBe('keep-me');
  ui.unmount();
  render(<Harness files={[main, file('bad.bib', '@book{open, title={')]} />);
  click('Bibliography');
  expect(screen.getByRole('alert').textContent).toContain('bad.bib');
  expect(button('Import .bib').disabled).toBe(true);
  expect(button('Export .bib').disabled).toBe(false);
});
