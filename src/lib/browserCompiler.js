import { bibliographyBackend } from '../features/bibliography/library';
import { projectBuild } from '../features/projects/projectBuild';

const ENGINE_MODE = 'combined';
const DRIVER = 'pdftex_bibtex8';
const MAIN_TEX_PATH = 'main.tex';
const PRINT_BUFFER_LIMIT = 400;

export const BROWSER_COMPILER_FIRST_LOAD_MB = 238;
export const DEFAULT_INIT_IDLE_TIMEOUT_MS = 150000;
export const DEFAULT_COMPILE_TIMEOUT_MS = 120000;

export class BrowserCompileError extends Error {
  constructor(message, { log = '', reason = 'compile' } = {}) {
    super(message);
    this.name = 'BrowserCompileError';
    this.log = log;
    this.reason = reason;
  }
}

export const getBusyTexBasePath = (baseUrl = import.meta.env.BASE_URL || '/') => {
  const base = String(baseUrl || '/').replace(/\/?$/, '/');
  return `${base}browser-compiler/busytex`;
};

const toAbsoluteUrl = (path) => {
  try {
    if (typeof document !== 'undefined' && document.baseURI) return new URL(path, document.baseURI).href;
  } catch { /* fall through */ }
  return path;
};

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d];

export const hasPdfMagic = (bytes) => {
  const view = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  return Boolean(view && view.byteLength >= PDF_MAGIC.length) && PDF_MAGIC.every((b, i) => view[i] === b);
};

const joinResultLog = (result) => {
  const log = typeof result?.log === 'string' ? result.log.trim() : '';
  if (log) return log;
  const entries = Array.isArray(result?.logs) ? result.logs : [];
  return entries
    .map((e) => [e?.cmd && `$ ${e.cmd}`, e?.log, e?.stdout, e?.stderr].filter(Boolean).join('\n'))
    .filter(Boolean)
    .join('\n\n');
};

export function createBrowserCompiler({
  loadModule = () => import('texlyre-busytex'),
  basePath = getBusyTexBasePath(),
  initIdleTimeoutMs = DEFAULT_INIT_IDLE_TIMEOUT_MS,
  compileTimeoutMs = DEFAULT_COMPILE_TIMEOUT_MS,
} = {}) {
  const busytexBasePath = toAbsoluteUrl(basePath);
  const preloadPackage = `${busytexBasePath}/texlive-recommended.js`;

  let runner = null;
  let initPromise = null;
  let mod = null;
  let queue = Promise.resolve();
  let prints = [];
  let progressListener = null;

  const recordPrint = (msg) => {
    prints.push(String(msg));
    if (prints.length > PRINT_BUFFER_LIMIT) prints = prints.slice(-PRINT_BUFFER_LIMIT);
  };
  const printLog = () => prints.join('\n');

  const attachWorkerTaps = (activeRunner, onFatal) => {
    const worker = activeRunner?.worker;
    if (!worker?.addEventListener) return () => {};
    const onMessage = ({ data }) => { if (data?.print) recordPrint(data.print); };
    const onError = (ev) => onFatal(`BrowserCompiler worker error: ${ev?.message || 'unknown error'}`);
    const onMessageError = () => onFatal('BrowserCompiler worker sent an unreadable message.');
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.addEventListener('messageerror', onMessageError);
    return () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      worker.removeEventListener('messageerror', onMessageError);
    };
  };

  const reset = () => {
    const current = runner;
    runner = null;
    initPromise = null;
    try { current?.terminate(); } catch { /* already gone */ }
  };

  const initialize = () => {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      try {
        mod = mod || (await loadModule());
      } catch (e) {
        throw new BrowserCompileError(`BrowserCompiler module failed to load: ${e?.message || e}`, { reason: 'init' });
      }
      const watchdog = (() => {
        let timer = null;
        let fail = () => {};
        return {
          arm(onTimeout) { fail = onTimeout; this.kick(); },
          kick() {
            clearTimeout(timer);
            timer = setTimeout(() => fail(), initIdleTimeoutMs);
          },
          stop() { clearTimeout(timer); },
        };
      })();

      const instance = new mod.BusyTexRunner({
        busytexBasePath,
        engineMode: ENGINE_MODE,
        preloadDataPackages: [preloadPackage],
        // Retries are ours: the library's internal retry would spawn a new worker after we terminate a stuck one.
        initRetries: 0,
        onDownloadProgress: (p) => {
          watchdog.kick();
          try { progressListener?.({ phase: 'download', ...p }); } catch { /* listener errors are not compiler errors */ }
        },
      });
      runner = instance;

      try {
        await new Promise((resolve, reject) => {
          watchdog.arm(() => reject(new BrowserCompileError(
            `BrowserCompiler initialization stalled for ${Math.round(initIdleTimeoutMs / 1000)}s without progress.`,
            { reason: 'init-timeout' },
          )));
          instance.initialize(true).then(resolve, reject);
        });
      } catch (e) {
        watchdog.stop();
        if (runner === instance) reset();
        try { await mod.deletePackageCache?.(preloadPackage); } catch { /* best effort so the next attempt re-downloads */ }
        if (e instanceof BrowserCompileError) {
          e.log = printLog();
          throw e;
        }
        throw new BrowserCompileError(
          `BrowserCompiler failed to initialize: ${e?.message || e}`,
          { log: printLog(), reason: 'init' },
        );
      }
      watchdog.stop();
      if (runner !== instance) {
        try { instance.terminate(); } catch { /* already gone */ }
        throw new BrowserCompileError('BrowserCompiler was reset during initialization.', { reason: 'init' });
      }
      return instance;
    })();
    const pending = initPromise;
    pending.catch(() => { if (initPromise === pending) initPromise = null; });
    return pending;
  };

  const runCompile = async (source, onProgress) => {
    prints = [];
    progressListener = onProgress || null;
    try {
      try { onProgress?.({ phase: 'initializing' }); } catch { /* ignore */ }
      const active = await initialize();
      try { onProgress?.({ phase: 'compiling' }); } catch { /* ignore */ }

      const { files, mainPath } = Array.isArray(source?.files) ? await projectBuild(source) :
        { files: [{ path: MAIN_TEX_PATH, content: String(source ?? '') }], mainPath: MAIN_TEX_PATH };
      if (files.some(file => typeof file.content === 'string' && file.content.includes('siunitx'))) {
        const bundle = await fetch(`${busytexBasePath}/siunitx-3.6.8.json`, { signal: AbortSignal.timeout(compileTimeoutMs) });
        if (!bundle.ok) throw new BrowserCompileError(`Could not load bundled siunitx (HTTP ${bundle.status}).`);
        const rootDirectory = mainPath.slice(0, mainPath.lastIndexOf('/') + 1);
        for (const file of await bundle.json()) {
          const path = rootDirectory + file.path;
          if (!files.some(input => input.path === path)) files.push({ ...file, path });
        }
      }
      const bibtex = bibliographyBackend(files, mainPath);
      let timer = null;
      let detach = () => {};
      try {
        const result = await new Promise((resolve, reject) => {
          const resetIfCurrent = () => { if (runner === active) reset(); };
          const fatal = (message, reason) => {
            resetIfCurrent();
            reject(new BrowserCompileError(message, { log: printLog(), reason }));
          };
          detach = attachWorkerTaps(active, (msg) => fatal(msg, 'worker'));
          timer = setTimeout(
            () => fatal(`BrowserCompiler timed out after ${Math.round(compileTimeoutMs / 1000)}s; the worker was reset.`, 'compile-timeout'),
            compileTimeoutMs,
          );
          active
            .compile(files, mainPath, bibtex, false, false, null, 'silent', DRIVER)
            .then(resolve, (e) => {
              resetIfCurrent();
              reject(new BrowserCompileError(`BrowserCompiler error: ${e?.message || e}`, { log: printLog(), reason: 'worker' }));
            });
        });
        const log = joinResultLog(result) || printLog();
        const pdf = result?.pdf;
        if (!result?.success || !pdf || !pdf.byteLength) {
          throw new BrowserCompileError(
            /^No pages of output/m.test(log) ? 'The document has no text to print yet, so there is no PDF.' :
              `LaTeX compilation failed (exit code ${result?.exitCode ?? 'unknown'}).`,
            { log: log || 'The compiler returned no log output.', reason: 'latex' },
          );
        }
        if (!hasPdfMagic(pdf)) {
          throw new BrowserCompileError('BrowserCompiler returned output that is not a PDF.', { log, reason: 'invalid-pdf' });
        }
        return { pdf: new Blob([pdf], { type: 'application/pdf' }), log };
      } finally {
        clearTimeout(timer);
        detach();
      }
    } finally {
      progressListener = null;
    }
  };

  const compile = (source, { onProgress, shouldRun } = {}) => {
    const job = queue.then(() => {
      if (shouldRun && !shouldRun()) {
        throw new BrowserCompileError('Superseded by a newer compile request.', { reason: 'superseded' });
      }
      return runCompile(source, onProgress);
    });
    queue = job.catch(() => {});
    return job;
  };

  return {
    compile,
    reset,
    isInitialized: () => Boolean(runner?.isInitialized?.()),
    basePath: busytexBasePath,
  };
}

let sharedCompiler = null;

export const getBrowserCompiler = () => {
  if (!sharedCompiler) sharedCompiler = createBrowserCompiler();
  return sharedCompiler;
};

export const compileLatexInBrowser = (source, options) => getBrowserCompiler().compile(source, options);
