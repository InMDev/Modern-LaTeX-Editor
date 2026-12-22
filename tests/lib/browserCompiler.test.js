import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('texlyre-busytex', () => {
  class BusyTexRunner {
    constructor(opts) { this.opts = opts; }
    initialize() { return Promise.resolve(); }
    isInitialized() { return true; }
    compile() {
      return Promise.resolve({ success: true, pdf: new Uint8Array([37, 80, 68, 70, 45]), log: 'shared ok' });
    }
    terminate() {}
  }
  return { BusyTexRunner, deletePackageCache: vi.fn() };
});

import {
  BrowserCompileError,
  BROWSER_COMPILER_FIRST_LOAD_MB,
  DEFAULT_COMPILE_TIMEOUT_MS,
  DEFAULT_INIT_IDLE_TIMEOUT_MS,
  compileLatexInBrowser,
  createBrowserCompiler,
  getBrowserCompiler,
  getBusyTexBasePath,
  hasPdfMagic,
} from '../../src/lib/browserCompiler';

const PDF_BYTES = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 53]);

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const makeBusyTex = () => {
  const runners = [];
  const state = {
    initImpl: () => Promise.resolve(),
    compileImpl: () => Promise.resolve({ success: true, pdf: PDF_BYTES, log: 'ok log' }),
  };
  class BusyTexRunner {
    constructor(opts) {
      this.opts = opts;
      this.worker = new EventTarget();
      this.initialized = false;
      this.initialize = vi.fn(async (...args) => {
        await state.initImpl(this, ...args);
        this.initialized = true;
      });
      this.compile = vi.fn((...args) => state.compileImpl(this, ...args));
      this.terminate = vi.fn(() => { this.initialized = false; });
      runners.push(this);
    }
    isInitialized() { return this.initialized; }
  }
  const mod = { BusyTexRunner, deletePackageCache: vi.fn(async () => {}) };
  const loadModule = vi.fn(async () => mod);
  return { mod, loadModule, runners, state };
};

const emitPrint = (runner, print) => {
  const ev = new Event('message');
  ev.data = { print };
  runner.worker.dispatchEvent(ev);
};

const expectRejection = async (promise) => {
  const err = await promise.then(
    () => { throw new Error('expected rejection'); },
    (e) => e,
  );
  expect(err).toBeInstanceOf(BrowserCompileError);
  return err;
};

describe('getBusyTexBasePath', () => {
  it('appends the busytex folder to the base url, normalizing the trailing slash', () => {
    expect(getBusyTexBasePath('/')).toBe('/browser-compiler/busytex');
    expect(getBusyTexBasePath('/repo')).toBe('/repo/browser-compiler/busytex');
    expect(getBusyTexBasePath('/repo/')).toBe('/repo/browser-compiler/busytex');
    expect(getBusyTexBasePath('')).toBe('/browser-compiler/busytex');
  });

  it('defaults to the vite base url', () => {
    expect(getBusyTexBasePath()).toBe('/browser-compiler/busytex');
  });

  it('exports sane defaults', () => {
    expect(BROWSER_COMPILER_FIRST_LOAD_MB).toBeGreaterThan(0);
    expect(DEFAULT_INIT_IDLE_TIMEOUT_MS).toBeGreaterThan(0);
    expect(DEFAULT_COMPILE_TIMEOUT_MS).toBeGreaterThan(0);
  });
});

describe('hasPdfMagic', () => {
  it('accepts %PDF- headers in Uint8Array and ArrayBuffer form', () => {
    expect(hasPdfMagic(PDF_BYTES)).toBe(true);
    expect(hasPdfMagic(PDF_BYTES.buffer.slice(0))).toBe(true);
  });

  it('rejects missing, short, or non-PDF bytes', () => {
    expect(hasPdfMagic(undefined)).toBe(false);
    expect(hasPdfMagic(null)).toBe(false);
    expect(hasPdfMagic(new Uint8Array([37, 80, 68, 70]))).toBe(false);
    expect(hasPdfMagic(new TextEncoder().encode('<html>404</html>'))).toBe(false);
    expect(hasPdfMagic(new ArrayBuffer(0))).toBe(false);
  });
});

describe('BrowserCompileError', () => {
  it('carries log and reason with defaults', () => {
    const plain = new BrowserCompileError('x');
    expect(plain.name).toBe('BrowserCompileError');
    expect(plain.log).toBe('');
    expect(plain.reason).toBe('compile');
    const detailed = new BrowserCompileError('y', { log: 'L', reason: 'latex' });
    expect(detailed).toBeInstanceOf(Error);
    expect(detailed.log).toBe('L');
    expect(detailed.reason).toBe('latex');
  });
});

describe('createBrowserCompiler: valid PDF', () => {
  it('returns a PDF blob and the log, configuring the runner as expected', async () => {
    const { loadModule, runners } = makeBusyTex();
    const compiler = createBrowserCompiler({ loadModule, basePath: '/app/browser-compiler/busytex' });
    const phases = [];

    const out = await compiler.compile('\\documentclass{article}', { onProgress: (p) => phases.push(p.phase) });

    expect(out.pdf).toBeInstanceOf(Blob);
    expect(out.pdf.type).toBe('application/pdf');
    expect(out.pdf.size).toBe(PDF_BYTES.byteLength);
    expect(out.log).toBe('ok log');
    expect(phases).toEqual(['initializing', 'compiling']);

    const expectedBase = new URL('/app/browser-compiler/busytex', document.baseURI).href;
    expect(compiler.basePath).toBe(expectedBase);
    expect(runners).toHaveLength(1);
    expect(runners[0].opts).toMatchObject({
      busytexBasePath: expectedBase,
      engineMode: 'combined',
      preloadDataPackages: [`${expectedBase}/texlive-recommended.js`],
      initRetries: 0,
    });
    expect(runners[0].initialize).toHaveBeenCalledWith(true);
    const [files, main, , , , , verbosity, driver] = runners[0].compile.mock.calls[0];
    expect(files).toEqual([{ path: 'main.tex', content: '\\documentclass{article}' }]);
    expect(main).toBe('main.tex');
    expect(verbosity).toBe('silent');
    expect(driver).toBe('pdftex_bibtex8');
  });

  it('coerces nullish source to an empty document string', async () => {
    const { loadModule, runners } = makeBusyTex();
    const compiler = createBrowserCompiler({ loadModule });
    await compiler.compile(undefined);
    expect(runners[0].compile.mock.calls[0][0]).toEqual([{ path: 'main.tex', content: '' }]);
  });

  it('loads the local siunitx runtime with an unchanged main file and retries a failed download', async () => {
    const { loadModule, runners } = makeBusyTex();
    const compiler = createBrowserCompiler({ loadModule });
    const source = '\\usepackage{siunitx}\n\\qty{5}{\\metre}';
    const runtime = [{ path: 'siunitx.sty', content: '% test package' }];
    const fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({ ok: true, json: async () => runtime });
    vi.stubGlobal('fetch', fetch);
    try {
      await expect(compiler.compile(source)).rejects.toThrow('Could not load bundled siunitx (HTTP 404)');
      expect(runners[0].compile).not.toHaveBeenCalled();
      await compiler.compile(source);
      expect(fetch.mock.calls[1][0]).toBe(compiler.basePath + '/siunitx-3.6.8.json');
      expect(runners[0].compile.mock.calls[0][0]).toEqual([{ path: 'main.tex', content: source }, ...runtime]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('initializes once and reuses the runner across compiles', async () => {
    const { loadModule, runners } = makeBusyTex();
    const compiler = createBrowserCompiler({ loadModule });
    expect(compiler.isInitialized()).toBe(false);
    await compiler.compile('a');
    await compiler.compile('b');
    expect(loadModule).toHaveBeenCalledTimes(1);
    expect(runners).toHaveLength(1);
    expect(runners[0].initialize).toHaveBeenCalledTimes(1);
    expect(runners[0].compile).toHaveBeenCalledTimes(2);
    expect(compiler.isInitialized()).toBe(true);
  });

  it('forwards download progress and ignores listener exceptions', async () => {
    const { loadModule, state } = makeBusyTex();
    state.initImpl = async (runner) => {
      runner.opts.onDownloadProgress({ loaded: 5, total: 10 });
    };
    const compiler = createBrowserCompiler({ loadModule });
    const events = [];
    const onProgress = (p) => {
      events.push(p);
      throw new Error('listener bug');
    };
    const out = await compiler.compile('x', { onProgress });
    expect(out.pdf.size).toBe(PDF_BYTES.byteLength);
    expect(events).toEqual([
      { phase: 'initializing' },
      { phase: 'download', loaded: 5, total: 10 },
      { phase: 'compiling' },
    ]);
  });
});

describe('createBrowserCompiler: invalid output and logs', () => {
  it('rejects unsuccessful results as latex errors with exit code and log', async () => {
    const { loadModule, state, runners } = makeBusyTex();
    state.compileImpl = async () => ({ success: false, exitCode: 1, log: '  ! Undefined control sequence.  ' });
    const compiler = createBrowserCompiler({ loadModule });
    const err = await expectRejection(compiler.compile('\\bad'));
    expect(err.reason).toBe('latex');
    expect(err.message).toContain('exit code 1');
    expect(err.log).toBe('! Undefined control sequence.');
    expect(runners[0].terminate).not.toHaveBeenCalled();
    expect(compiler.isInitialized()).toBe(true);
  });

  it('rejects a "successful" result with an empty PDF', async () => {
    const { loadModule, state } = makeBusyTex();
    state.compileImpl = async () => ({ success: true, pdf: new Uint8Array(0), log: 'no pages' });
    const err = await expectRejection(createBrowserCompiler({ loadModule }).compile('x'));
    expect(err.reason).toBe('latex');
    expect(err.message).toContain('exit code unknown');
    expect(err.log).toBe('no pages');
  });

  it('rejects successful output that is not a PDF', async () => {
    const { loadModule, state, runners } = makeBusyTex();
    state.compileImpl = async () => ({ success: true, pdf: new TextEncoder().encode('<!doctype html>'), log: 'odd' });
    const compiler = createBrowserCompiler({ loadModule });
    const err = await expectRejection(compiler.compile('x'));
    expect(err.reason).toBe('invalid-pdf');
    expect(err.message).toBe('BrowserCompiler returned output that is not a PDF.');
    expect(err.log).toBe('odd');
    expect(runners[0].terminate).not.toHaveBeenCalled();
  });

  it('accepts a PDF returned as an ArrayBuffer', async () => {
    const { loadModule, state } = makeBusyTex();
    state.compileImpl = async () => ({ success: true, pdf: PDF_BYTES.buffer.slice(0), log: 'ab' });
    const out = await createBrowserCompiler({ loadModule }).compile('x');
    expect(out.pdf.size).toBe(PDF_BYTES.byteLength);
  });

  it('rejects a missing result with a fallback log message', async () => {
    const { loadModule, state } = makeBusyTex();
    state.compileImpl = async () => undefined;
    const err = await expectRejection(createBrowserCompiler({ loadModule }).compile('x'));
    expect(err.reason).toBe('latex');
    expect(err.log).toBe('The compiler returned no log output.');
  });

  it('joins structured logs entries when no flat log is present', async () => {
    const { loadModule, state } = makeBusyTex();
    state.compileImpl = async () => ({
      success: false,
      exitCode: 2,
      logs: [
        { cmd: 'pdftex main.tex', log: 'pdftex log', stdout: 'out', stderr: 'err' },
        null,
        { stderr: 'bibtex8 failed' },
      ],
    });
    const err = await expectRejection(createBrowserCompiler({ loadModule }).compile('x'));
    expect(err.log).toBe('$ pdftex main.tex\npdftex log\nout\nerr\n\nbibtex8 failed');
  });

  it('falls back to worker print output when the result has no log', async () => {
    const { loadModule, state } = makeBusyTex();
    state.compileImpl = async (runner) => {
      emitPrint(runner, 'This is pdfTeX');
      emitPrint(runner, 'Output written on main.pdf');
      runner.worker.dispatchEvent(new Event('message'));
      return { success: true, pdf: PDF_BYTES };
    };
    const out = await createBrowserCompiler({ loadModule }).compile('x');
    expect(out.log).toBe('This is pdfTeX\nOutput written on main.pdf');
  });

  it('keeps only the most recent 400 print lines and clears them between compiles', async () => {
    const { loadModule, state } = makeBusyTex();
    state.compileImpl = async (runner) => {
      for (let i = 0; i < 450; i += 1) emitPrint(runner, `line ${i}`);
      return { success: true, pdf: PDF_BYTES };
    };
    const compiler = createBrowserCompiler({ loadModule });
    const lines = (await compiler.compile('x')).log.split('\n');
    expect(lines).toHaveLength(400);
    expect(lines[0]).toBe('line 50');
    expect(lines[399]).toBe('line 449');

    state.compileImpl = async (runner) => {
      emitPrint(runner, 'fresh');
      return { success: true, pdf: PDF_BYTES };
    };
    expect((await compiler.compile('y')).log).toBe('fresh');
  });

  it('detaches worker listeners after a compile', async () => {
    const { loadModule, runners } = makeBusyTex();
    const compiler = createBrowserCompiler({ loadModule });
    await compiler.compile('x');
    const worker = runners[0].worker;
    const remove = vi.spyOn(worker, 'removeEventListener');
    await compiler.compile('y');
    expect(remove.mock.calls.map(([type]) => type).sort()).toEqual(['error', 'message', 'messageerror']);
  });

  it('works with runners that expose no worker', async () => {
    const { loadModule, state } = makeBusyTex();
    const realInit = state.initImpl;
    state.initImpl = async (runner, ...args) => { runner.worker = undefined; return realInit(runner, ...args); };
    const out = await createBrowserCompiler({ loadModule }).compile('x');
    expect(out.log).toBe('ok log');
  });
});

describe('createBrowserCompiler: errors and recovery', () => {
  it('wraps compile rejections as worker errors, resets, and recovers on the next call', async () => {
    const { loadModule, state, runners } = makeBusyTex();
    state.compileImpl = async (runner) => {
      emitPrint(runner, 'before crash');
      throw new Error('wasm abort');
    };
    const compiler = createBrowserCompiler({ loadModule });
    const err = await expectRejection(compiler.compile('x'));
    expect(err.reason).toBe('worker');
    expect(err.message).toBe('BrowserCompiler error: wasm abort');
    expect(err.log).toBe('before crash');
    expect(runners[0].terminate).toHaveBeenCalledTimes(1);
    expect(compiler.isInitialized()).toBe(false);

    state.compileImpl = async () => ({ success: true, pdf: PDF_BYTES, log: 'recovered' });
    const out = await compiler.compile('x');
    expect(out.log).toBe('recovered');
    expect(runners).toHaveLength(2);
    expect(loadModule).toHaveBeenCalledTimes(1);
  });

  it('stringifies non-Error compile rejections', async () => {
    const { loadModule, state } = makeBusyTex();
    state.compileImpl = () => Promise.reject('plain failure');
    const err = await expectRejection(createBrowserCompiler({ loadModule }).compile('x'));
    expect(err.message).toBe('BrowserCompiler error: plain failure');
  });

  it('fails fast on a worker error event and resets the runner', async () => {
    const { loadModule, state, runners } = makeBusyTex();
    state.compileImpl = (runner) => {
      const ev = new Event('error');
      ev.message = 'out of memory';
      queueMicrotask(() => runner.worker.dispatchEvent(ev));
      return new Promise(() => {});
    };
    const compiler = createBrowserCompiler({ loadModule });
    const err = await expectRejection(compiler.compile('x'));
    expect(err.reason).toBe('worker');
    expect(err.message).toBe('BrowserCompiler worker error: out of memory');
    expect(runners[0].terminate).toHaveBeenCalledTimes(1);
  });

  it('reports an unknown worker error when the event has no message', async () => {
    const { loadModule, state } = makeBusyTex();
    state.compileImpl = (runner) => {
      queueMicrotask(() => runner.worker.dispatchEvent(new Event('error')));
      return new Promise(() => {});
    };
    const err = await expectRejection(createBrowserCompiler({ loadModule }).compile('x'));
    expect(err.message).toBe('BrowserCompiler worker error: unknown error');
  });

  it('fails on an unreadable worker message', async () => {
    const { loadModule, state, runners } = makeBusyTex();
    state.compileImpl = (runner) => {
      queueMicrotask(() => runner.worker.dispatchEvent(new Event('messageerror')));
      return new Promise(() => {});
    };
    const err = await expectRejection(createBrowserCompiler({ loadModule }).compile('x'));
    expect(err.reason).toBe('worker');
    expect(err.message).toBe('BrowserCompiler worker sent an unreadable message.');
    expect(runners[0].terminate).toHaveBeenCalledTimes(1);
  });

  it('wraps initialization failures, clears the package cache, and retries on the next call', async () => {
    const { loadModule, mod, state, runners } = makeBusyTex();
    state.initImpl = async () => { throw new Error('404 texlive-recommended.data'); };
    const compiler = createBrowserCompiler({ loadModule, basePath: '/b' });
    const err = await expectRejection(compiler.compile('x'));
    expect(err.reason).toBe('init');
    expect(err.message).toBe('BrowserCompiler failed to initialize: 404 texlive-recommended.data');
    expect(runners[0].terminate).toHaveBeenCalledTimes(1);
    expect(mod.deletePackageCache).toHaveBeenCalledWith(`${compiler.basePath}/texlive-recommended.js`);

    state.initImpl = async () => {};
    const out = await compiler.compile('x');
    expect(out.pdf.size).toBe(PDF_BYTES.byteLength);
    expect(runners).toHaveLength(2);
  });

  it('tolerates a failing package-cache cleanup and a module without one', async () => {
    const { loadModule, mod, state } = makeBusyTex();
    state.initImpl = async () => { throw new Error('boom'); };
    mod.deletePackageCache.mockRejectedValueOnce(new Error('idb locked'));
    const compiler = createBrowserCompiler({ loadModule });
    expect((await expectRejection(compiler.compile('x'))).reason).toBe('init');

    delete mod.deletePackageCache;
    expect((await expectRejection(compiler.compile('x'))).reason).toBe('init');
  });

  it('propagates module load failures as init errors', async () => {
    const loadModule = vi.fn().mockRejectedValueOnce(new Error('chunk load failed'));
    const err = await expectRejection(createBrowserCompiler({ loadModule }).compile('x'));
    expect(err.reason).toBe('init');
    expect(err.message).toContain('chunk load failed');
  });

  it('rejects and discards a runner when reset happens during initialization', async () => {
    const { loadModule, state, runners } = makeBusyTex();
    const init = deferred();
    state.initImpl = () => init.promise;
    const compiler = createBrowserCompiler({ loadModule });
    const pending = expectRejection(compiler.compile('x'));
    await vi.waitFor(() => expect(runners).toHaveLength(1));
    compiler.reset();
    init.resolve();
    const err = await pending;
    expect(err.reason).toBe('init');
    expect(err.message).toBe('BrowserCompiler was reset during initialization.');
    expect(runners[0].terminate).toHaveBeenCalled();
    expect(runners[0].compile).not.toHaveBeenCalled();

    state.initImpl = async () => {};
    await expect(compiler.compile('x')).resolves.toMatchObject({ log: 'ok log' });
    expect(runners).toHaveLength(2);
  });

  it('reset terminates the runner and swallows terminate errors', async () => {
    const { loadModule, runners } = makeBusyTex();
    const compiler = createBrowserCompiler({ loadModule });
    await compiler.compile('x');
    runners[0].terminate.mockImplementation(() => { throw new Error('already dead'); });
    expect(() => compiler.reset()).not.toThrow();
    expect(compiler.isInitialized()).toBe(false);
    expect(() => compiler.reset()).not.toThrow();
    await compiler.compile('y');
    expect(runners).toHaveLength(2);
  });
});

describe('createBrowserCompiler: timeouts', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('times out a stuck compile, resets the worker, and recovers', async () => {
    const { loadModule, state, runners } = makeBusyTex();
    state.compileImpl = (runner) => {
      emitPrint(runner, 'stuck at page 3');
      return new Promise(() => {});
    };
    const compiler = createBrowserCompiler({ loadModule, compileTimeoutMs: 5000 });
    const pending = expectRejection(compiler.compile('x'));
    await vi.advanceTimersByTimeAsync(4999);
    expect(runners[0].terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const err = await pending;
    expect(err.reason).toBe('compile-timeout');
    expect(err.message).toBe('BrowserCompiler timed out after 5s; the worker was reset.');
    expect(err.log).toBe('stuck at page 3');
    expect(runners[0].terminate).toHaveBeenCalledTimes(1);

    state.compileImpl = async () => ({ success: true, pdf: PDF_BYTES, log: 'fine' });
    const out = await compiler.compile('x');
    expect(out.log).toBe('fine');
    expect(runners).toHaveLength(2);
  });

  it('clears the compile timer after success so it never fires later', async () => {
    const { loadModule, runners } = makeBusyTex();
    const compiler = createBrowserCompiler({ loadModule, compileTimeoutMs: 1000 });
    await compiler.compile('x');
    await vi.advanceTimersByTimeAsync(5000);
    expect(runners[0].terminate).not.toHaveBeenCalled();
    expect(compiler.isInitialized()).toBe(true);
  });

  it('times out an initialization that stalls without progress and allows a retry', async () => {
    const { loadModule, mod, state, runners } = makeBusyTex();
    state.initImpl = () => new Promise(() => {});
    const compiler = createBrowserCompiler({ loadModule, initIdleTimeoutMs: 3000 });
    const pending = expectRejection(compiler.compile('x'));
    await vi.advanceTimersByTimeAsync(3000);
    const err = await pending;
    expect(err.reason).toBe('init-timeout');
    expect(err.message).toBe('BrowserCompiler initialization stalled for 3s without progress.');
    expect(runners[0].terminate).toHaveBeenCalledTimes(1);
    expect(mod.deletePackageCache).toHaveBeenCalledTimes(1);

    state.initImpl = async () => {};
    await expect(compiler.compile('x')).resolves.toMatchObject({ log: 'ok log' });
    expect(runners).toHaveLength(2);
  });

  it('download progress keeps the init watchdog alive', async () => {
    const { loadModule, state, runners } = makeBusyTex();
    const init = deferred();
    state.initImpl = () => init.promise;
    const compiler = createBrowserCompiler({ loadModule, initIdleTimeoutMs: 3000 });
    const result = compiler.compile('x');
    await vi.advanceTimersByTimeAsync(2000);
    runners[0].opts.onDownloadProgress({ loaded: 1 });
    await vi.advanceTimersByTimeAsync(2000);
    runners[0].opts.onDownloadProgress({ loaded: 2 });
    await vi.advanceTimersByTimeAsync(2000);
    init.resolve();
    await expect(result).resolves.toMatchObject({ log: 'ok log' });
    expect(runners[0].terminate).not.toHaveBeenCalled();
  });
});

describe('createBrowserCompiler: concurrency', () => {
  it('serializes compiles so only one runs at a time, in order', async () => {
    const { loadModule, state, runners } = makeBusyTex();
    const gates = [];
    let active = 0;
    let maxActive = 0;
    state.compileImpl = (_runner, files) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      const gate = deferred();
      gates.push(gate);
      return gate.promise.then(() => {
        active -= 1;
        return { success: true, pdf: PDF_BYTES, log: files[0].content };
      });
    };
    const compiler = createBrowserCompiler({ loadModule });
    const first = compiler.compile('first');
    const second = compiler.compile('second');
    await vi.waitFor(() => expect(gates).toHaveLength(1));
    await Promise.resolve();
    expect(gates).toHaveLength(1);
    gates[0].resolve();
    expect((await first).log).toBe('first');
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    gates[1].resolve();
    expect((await second).log).toBe('second');
    expect(maxActive).toBe(1);
    expect(runners).toHaveLength(1);
  });

  it('a failed compile does not block the queue', async () => {
    const { loadModule, state } = makeBusyTex();
    let call = 0;
    state.compileImpl = async () => {
      call += 1;
      if (call === 1) return { success: false, exitCode: 1, log: 'bad' };
      return { success: true, pdf: PDF_BYTES, log: 'good' };
    };
    const compiler = createBrowserCompiler({ loadModule });
    const [a, b] = await Promise.allSettled([compiler.compile('a'), compiler.compile('b')]);
    expect(a.status).toBe('rejected');
    expect(a.reason.reason).toBe('latex');
    expect(b.status).toBe('fulfilled');
    expect(b.value.log).toBe('good');
  });

  it('skips queued jobs whose shouldRun returns false', async () => {
    const { loadModule, state, runners } = makeBusyTex();
    const gate = deferred();
    state.compileImpl = (_r, files) => gate.promise.then(() => ({ success: true, pdf: PDF_BYTES, log: files[0].content }));
    const compiler = createBrowserCompiler({ loadModule });
    let latest = 1;
    const first = compiler.compile('v1', { shouldRun: () => latest === 1 });
    latest = 2;
    const stale = compiler.compile('v2-stale', { shouldRun: () => false });
    const newest = compiler.compile('v3', { shouldRun: () => true });
    gate.resolve();
    const [r1, r2, r3] = await Promise.allSettled([first, stale, newest]);
    expect(r1.status).toBe('rejected');
    expect(r1.reason.reason).toBe('superseded');
    expect(r2.status).toBe('rejected');
    expect(r2.reason.reason).toBe('superseded');
    expect(r2.reason.message).toBe('Superseded by a newer compile request.');
    expect(r3.status).toBe('fulfilled');
    expect(r3.value.log).toBe('v3');
    expect(runners[0].compile).toHaveBeenCalledTimes(1);
  });

  it('concurrent first compiles share a single initialization', async () => {
    const { loadModule, state, runners } = makeBusyTex();
    const init = deferred();
    state.initImpl = () => init.promise;
    const compiler = createBrowserCompiler({ loadModule });
    const jobs = [compiler.compile('a'), compiler.compile('b'), compiler.compile('c')];
    await vi.waitFor(() => expect(runners).toHaveLength(1));
    init.resolve();
    await Promise.all(jobs);
    expect(runners).toHaveLength(1);
    expect(runners[0].initialize).toHaveBeenCalledTimes(1);
    expect(runners[0].compile).toHaveBeenCalledTimes(3);
  });
});

describe('shared compiler', () => {
  it('getBrowserCompiler returns a singleton using texlyre-busytex by default', async () => {
    const a = getBrowserCompiler();
    expect(getBrowserCompiler()).toBe(a);
    expect(a.basePath).toBe(new URL('/browser-compiler/busytex', document.baseURI).href);
    const out = await compileLatexInBrowser('\\documentclass{article}');
    expect(out.log).toBe('shared ok');
    expect(out.pdf.type).toBe('application/pdf');
    expect(a.isInitialized()).toBe(true);
  });
});
