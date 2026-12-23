import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import ProjectEditor from './features/projects/ProjectEditor.jsx'
import { ENABLE_SHARING } from './constants/flags'
import './index.css'
// Bundle KaTeX styles locally to avoid CDN/CSP issues
import 'katex/dist/katex.min.css'

const SharedWorkspace = React.lazy(() => import('./features/sharing/SharedWorkspace'));
const mode = new URLSearchParams(location.search).get('mode');

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {mode === 'shared' ? ENABLE_SHARING ? <React.Suspense fallback={<p role="status">Opening shared project…</p>}><SharedWorkspace /></React.Suspense> :
      <main className="mx-auto mt-16 max-w-lg space-y-4 rounded-lg border bg-white p-6 text-slate-800">
        <h1 className="text-xl font-semibold">Sharing is turned off</h1>
        <p>This version of Texure cannot open share links. Nothing was loaded from the link.</p>
        <a className="block text-sm text-blue-700 underline" href={location.pathname}>Open my editor</a>
      </main> :
      mode === 'document' ? <App /> : <ProjectEditor />}
  </React.StrictMode>
)
