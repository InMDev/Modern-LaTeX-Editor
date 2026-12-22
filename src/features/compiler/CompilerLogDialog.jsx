import React from 'react';
import { X } from 'lucide-react';

export default function CompilerLogDialog({ loading, compilerMode, compileSummary, logText, onClose }) {
  return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
        <div className="w-[90vw] max-w-3xl max-h-[80vh] bg-white rounded-lg shadow-xl border border-slate-200 flex flex-col">
          <div className="flex items-center justify-between px-4 py-2 border-b border-slate-200">
            <div className="text-sm font-semibold text-slate-700">LaTeX Compiler Log</div>
            <button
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
              className="px-3 py-1.5 text-xs rounded bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>
      </div>
  );
}
