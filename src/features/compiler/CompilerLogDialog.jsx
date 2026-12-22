import React from 'react';
import { X } from 'lucide-react';
import { useModalDialog } from './useModalDialog';

export default function CompilerLogDialog({ loading, compilerMode, compileSummary, logText, onClose }) {
  const dialog = useModalDialog();
  return (
      <dialog ref={dialog} aria-labelledby="compiler-log-title" onCancel={(event) => { event.preventDefault(); onClose(); }}
        className="m-auto w-[90vw] max-w-3xl rounded-lg border border-slate-200 bg-white text-slate-800 shadow-xl backdrop:bg-black/40">
        <div className="flex max-h-[80dvh] flex-col">
          <div className="flex items-center justify-between px-4 py-2 border-b border-slate-200">
            <h2 id="compiler-log-title" className="text-sm font-semibold text-slate-700">LaTeX Compiler Log</h2>
            <button
              type="button"
              className="p-1 rounded hover:bg-slate-100"
              onClick={onClose}
              title="Close"
            >
              <X size={16} />
            </button>
          </div>
          <div className="p-3 overflow-auto">
            {loading ? (
              <div className="text-xs text-slate-500">{compilerMode === 'wasm' ? compileSummary || 'Compiling…' : 'Fetching log…'}</div>
            ) : (
              <pre className="text-xs leading-relaxed whitespace-pre-wrap break-words bg-slate-50 border border-slate-200 rounded p-3 text-slate-800">
{logText}
              </pre>
            )}
          </div>
          <div className="px-4 py-2 border-t border-slate-200 flex justify-end">
            <button
              type="button"
              className="px-3 py-1.5 text-xs rounded bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>
      </dialog>
  );
}
