import React from 'react';
import { ChevronDown, NotebookPen } from 'lucide-react';
import Menu from './Menu';

export const headerIcon = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 aria-expanded:bg-blue-50 disabled:opacity-50';

// The bar at the top of the single-document editor and of the project workspace.
// `fileItems` are Menu items with an `onSelect`. `start`, `title`, `view` and `actions` are elements.
export default function WorkspaceHeader({ start, title, status, problem, progress, fileItems, fileMenuRef, view, actions }) {
  return (
    <header className="z-20 grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 shadow-sm sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        {start}
        <div className="hidden shrink-0 rounded-lg bg-blue-600 p-1.5 text-white sm:block">
          <NotebookPen size={22} aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">{title}</div>
          <p role={problem ? 'alert' : 'status'} className={'mt-0.5 max-w-72 text-[11px] ' + (problem ? 'text-red-700' : 'text-slate-500')}>
            {problem || status}
          </p>
          {progress && <div role="status" className="text-xs text-slate-500">{progress}</div>}
          <div className="mt-0.5 flex items-center gap-1">
            <Menu ariaLabel="File menu" buttonRef={fileMenuRef} items={fileItems} onChoose={item => item.onSelect()}>
              File <ChevronDown size={14} aria-hidden="true" className="text-slate-500" />
            </Menu>
          </div>
        </div>
      </div>
      <div className="col-span-2 row-start-2 flex flex-col items-center gap-2 justify-self-center sm:col-span-1 sm:col-start-2 sm:row-start-1">{view}</div>
      <div className="col-start-2 row-start-1 flex items-center gap-2 justify-self-end sm:col-start-3">{actions}</div>
    </header>
  );
}
