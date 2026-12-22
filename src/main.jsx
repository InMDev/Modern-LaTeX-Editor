import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import ProjectEditor from './features/projects/ProjectEditor.jsx'
import './index.css'
// Bundle KaTeX styles locally to avoid CDN/CSP issues
import 'katex/dist/katex.min.css'

const SharedWorkspace = React.lazy(() => import('./features/sharing/SharedWorkspace'));
const mode = new URLSearchParams(location.search).get('mode');

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {mode === 'shared' ? <React.Suspense fallback={<p role="status">Opening shared project…</p>}><SharedWorkspace /></React.Suspense> :
      mode === 'project' ? <ProjectEditor /> : <App />}
  </React.StrictMode>
)
