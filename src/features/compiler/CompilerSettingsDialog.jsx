import React from 'react';
import { FileText, Settings, X } from 'lucide-react';
import { BROWSER_COMPILER_FIRST_LOAD_MB } from '../../lib/browserCompiler';
import { ENABLE_REMOTE_COMPILER } from '../../constants/flags';
import { COMPILER_NOTICE_URL } from './useCompilerPreferences';
import { useModalDialog } from './useModalDialog';

export default function CompilerSettingsDialog({
  compilerMode,
  onSelectCompilerMode,
  autosaveEnabled,
  autosaveDisabled,
  autosaveProblem,
  onToggleAutosave,
  onShowLogs,
  onClose,
}) {
  const dialog = useModalDialog();
  const browserCompiler = (
    <div>
      <span className="font-medium text-slate-800">In-Browser WASM (Experimental)</span>
      <p className="text-xs text-slate-500 mt-0.5">
        Compiles with pdfLaTeX (BusyTeX, TeX Live recommended and siunitx) in a Web Worker; the browser compiler does not send your source to a compilation service. The first compile downloads about {BROWSER_COMPILER_FIRST_LOAD_MB} MB, which the browser then caches. Nothing is downloaded until you export, preview or choose Show logs. Available packages come from the bundled distribution. BibTeX and Biber are unavailable.{' '}
        <a href={COMPILER_NOTICE_URL} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Licenses and source</a>
      </p>
    </div>
  );
  return (
      <dialog ref={dialog} aria-labelledby="settings-title" onCancel={(event) => { event.preventDefault(); onClose(); }}
        className="m-auto max-h-[90dvh] w-[92vw] max-w-md overflow-auto rounded-lg border border-slate-200 bg-white text-slate-800 shadow-xl backdrop:bg-black/40">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200">
            <h2 id="settings-title" className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              <Settings size={16} aria-hidden="true" /> Settings
            </h2>
            <button
              className="p-1 rounded hover:bg-slate-100"
              onClick={onClose}
              type="button"
              aria-label="Close settings"
              title="Close"
            >
              <X size={16} />
            </button>
          </div>
          <div className="p-4 flex flex-col gap-4">
            <section aria-labelledby="editor-settings-title" className="border-b border-slate-200 pb-4">
              <h3 id="editor-settings-title" className="mb-2 text-xs font-semibold text-slate-600">Editor</h3>
              <label className="flex w-fit items-center gap-2 text-sm font-medium text-slate-800">
                <input type="checkbox" className="accent-blue-600" checked={Boolean(autosaveEnabled)}
                  disabled={autosaveDisabled} onChange={onToggleAutosave} />
                Autosave
              </label>
              {autosaveProblem && <p role="alert" className="mt-2 text-xs text-red-700">{autosaveProblem}</p>}
            </section>
            {ENABLE_REMOTE_COMPILER ? (
              <fieldset>
                <legend className="mb-2 text-xs font-semibold text-slate-600">Compilation Engine</legend>
                <div className="flex flex-col gap-2">
                  <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="compilerMode"
                      value="wasm"
                      checked={compilerMode === 'wasm'}
                      onChange={() => onSelectCompilerMode('wasm')}
                      className="mt-0.5"
                    />
                    {browserCompiler}
                  </label>

                  <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="compilerMode"
                      value="remote"
                      checked={compilerMode === 'remote'}
                      onChange={() => onSelectCompilerMode('remote')}
                      className="mt-0.5"
                    />
                    <div>
                      <span className="font-medium text-slate-800">Remote Server (latexonline.cc / RTEX)</span>
                      <p className="text-xs text-slate-500 mt-0.5">Sends your source to public compilers through the dev server's /api proxy. Requires internet and is subject to server availability and throttling.</p>
                    </div>
                  </label>
                </div>
              </fieldset>
            ) : (
              <section aria-labelledby="compiler-settings-title" className="text-sm">
                <h3 id="compiler-settings-title" className="mb-2 text-xs font-semibold text-slate-600">Compilation Engine</h3>
                {browserCompiler}
              </section>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
              <button type="button" onClick={onShowLogs} className="inline-flex items-center gap-2 rounded border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                <FileText size={14} aria-hidden="true" /> Show logs
              </button>
              <button
                type="button"
                className="px-4 py-2 rounded bg-blue-600 text-white hover:bg-blue-700 text-xs font-medium"
                onClick={onClose}
              >
                Done
              </button>
            </div>
          </div>
      </dialog>
  );
}
