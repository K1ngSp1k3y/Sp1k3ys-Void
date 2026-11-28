/**
 * Shared API client for Void.
 * - bounded concurrency with abortable queueing
 * - in-flight de-duplication for identical anonymous GETs
 * - short-lived in-memory cache for public JSON GET responses
 * - timeouts, Retry-After-aware jittered retries for transient GET failures
 * - mutating requests are never cached or automatically replayed
 */
export function createApiClient({
  maxConcurrency = 6,
  cacheTtlMs = 180_000,
  maxRetries = 2,
  maxRetryDelayMs = 4_000,
  fetchImpl = (...args) => fetch(...args),
  onDiagnostics = null,
} = {}) {
  const cache = new Map();
  const inFlight = new Map();
  const queue = [];
  let active = 0;
  const diagnostics = {
    ok: 0, failed: 0, limited: 0, timedOut: 0,
    cached: 0, deduplicated: 0, retried: 0, active: 0, queued: 0,
  };

  function notify() {
    diagnostics.active = active;
    diagnostics.queued = queue.length;
    try { onDiagnostics?.({ ...diagnostics }); } catch { /* UI callbacks never break requests. */ }
  }

  function abortError(signal) {
    return signal?.reason instanceof Error
      ? signal.reason
      : new DOMException('Request was cancelled', 'AbortError');
  }

  function acquireSlot(signal) {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    if (active < maxConcurrency) {
      active += 1;
      notify();
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, signal, onAbort: null };
      entry.onAbort = () => {
        const index = queue.indexOf(entry);
        if (index >= 0) queue.splice(index, 1);
        signal?.removeEventListener('abort', entry.onAbort);
        notify();
        reject(abortError(signal));
      };
      signal?.addEventListener('abort', entry.onAbort, { once: true });
      queue.push(entry);
      notify();
    });
  }

  function releaseSlot() {
    while (queue.length) {
      const next = queue.shift();
      next.signal?.removeEventListener('abort', next.onAbort);
      if (next.signal?.aborted) {
        next.reject(abortError(next.signal));
        continue;
      }
      // The current active slot is handed to the queued request.
      next.resolve();
      notify();
      return;
    }
    active = Math.max(0, active - 1);
    notify();
  }

  function retryDelayFrom(response, attempt) {
    const value = response?.headers?.get('Retry-After') || '';
    const seconds = Number(value);
    const date = Date.parse(value);
    const fromServer = value.trim() && Number.isFinite(seconds)
      ? seconds * 1_000
      : Number.isFinite(date) ? date - Date.now() : 0;
    const exponential = 350 * (2 ** attempt);
    const jitter = Math.floor(Math.random() * 220);
    return Math.max(200, Math.min(maxRetryDelayMs, fromServer || exponential + jitter));
  }

  function cacheableResponse(response, method, options) {
    if (method !== 'GET' || !response.ok || response.status === 204 || response.status === 205 || options.cache === 'no-store') return false;
    if (options.credentials === 'include') return false;
    const cacheControl = response.headers.get('Cache-Control') || '';
    if (/(?:^|,)\s*(?:no-store|private)\b/i.test(cacheControl)) return false;
    if ((response.headers.get('Vary') || '').trim() === '*') return false;
    if (response.headers.has('Set-Cookie')) return false;
    const headers = new Headers(options.headers || {});
    if (headers.has('Authorization') || headers.has('Cookie')) return false;
    return /application\/(?:[\w.+-]*\+)?json/i.test(response.headers.get('Content-Type') || '');
  }

  function makeResponse(record) {
    return new Response(record.body, {
      status: record.status,
      statusText: record.statusText,
      headers: record.headers,
    });
  }

  function stableHeaders(headersLike) {
    const headers = new Headers(headersLike || {});
    return [...headers.entries()].sort(([a], [b]) => a.localeCompare(b));
  }

  async function performRequest(url, fetchOptions, timeoutMs, retries, externalSignal) {
    let lastError = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      let slotHeld = false;
      let delay = 0;
      try {
        await acquireSlot(externalSignal);
        slotHeld = true;
        if (externalSignal?.aborted) throw abortError(externalSignal);
        const controller = new AbortController();
        let callerAborted = false;
        const forwardAbort = () => {
          callerAborted = true;
          controller.abort(externalSignal?.reason);
        };
        externalSignal?.addEventListener('abort', forwardAbort, { once: true });
        const timer = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), Math.max(500, Number(timeoutMs) || 7_000));
        try {
          const response = await fetchImpl(url, { ...fetchOptions, signal: controller.signal });
          const transient = response.status === 429 || [500, 502, 503, 504].includes(response.status);
          if (transient && attempt < retries) {
            if (response.status === 429) diagnostics.limited += 1;
            diagnostics.retried += 1;
            delay = retryDelayFrom(response, attempt);
            try { await response.body?.cancel(); } catch { /* Ignore cancellation errors. */ }
          } else {
            if (response.status === 429) diagnostics.limited += 1;
            if (response.ok) diagnostics.ok += 1;
            else diagnostics.failed += 1;
            notify();
            return response;
          }
        } finally {
          clearTimeout(timer);
          externalSignal?.removeEventListener('abort', forwardAbort);
        }
      } catch (error) {
        lastError = error;
        if (error?.name === 'AbortError' || error?.name === 'TimeoutError') diagnostics.timedOut += 1;
        if (externalSignal?.aborted || attempt >= retries) {
          diagnostics.failed += 1;
          notify();
          throw error;
        }
        diagnostics.retried += 1;
        delay = Math.min(maxRetryDelayMs, 350 * (2 ** attempt) + Math.floor(Math.random() * 220));
      } finally {
        if (slotHeld) releaseSlot();
      }
      notify();
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    }
    diagnostics.failed += 1;
    notify();
    throw lastError || new Error('Request failed after retry attempts.');
  }

  async function request(url, options = {}, timeoutMs = 7_000) {
    const {
      retry: retryEnabled = true,
      retries: requestedRetries,
      signal: externalSignal,
      ...fetchOptions
    } = options || {};
    const method = String(fetchOptions.method || 'GET').toUpperCase();
    const isGet = method === 'GET';
    const requestHeaders = new Headers(fetchOptions.headers || {});
    let sameOriginRequest = false;
    try {
      if (typeof location !== 'undefined') sameOriginRequest = new URL(String(url), location.href).origin === location.origin;
    } catch { /* Unparseable URLs are handled by fetch itself; do not cache them. */ }
    const hasPrivateHeaders = requestHeaders.has('Authorization') || requestHeaders.has('Cookie');
    const mayUseAnonymousCache = isGet && !externalSignal && fetchOptions.cache !== 'no-store'
      && fetchOptions.credentials !== 'include' && !hasPrivateHeaders
      && (!sameOriginRequest || fetchOptions.credentials === 'omit');
    const canShare = mayUseAnonymousCache && !externalSignal;
    const cacheKey = mayUseAnonymousCache
      ? `${String(url)}::${JSON.stringify(stableHeaders(fetchOptions.headers))}`
      : null;

    if (cacheKey) {
      const cached = cache.get(cacheKey);
      if (cached && Date.now() - cached.savedAt < cacheTtlMs) {
        diagnostics.cached += 1;
        notify();
        return makeResponse(cached);
      }
      if (cached) cache.delete(cacheKey);
    }

    if (canShare && cacheKey && inFlight.has(cacheKey)) {
      diagnostics.deduplicated += 1;
      notify();
      return (await inFlight.get(cacheKey)).clone();
    }

    const retries = isGet && retryEnabled !== false
      ? Math.max(0, Math.min(maxRetries, Number.isFinite(Number(requestedRetries)) ? Number(requestedRetries) : maxRetries))
      : 0;
    const run = async () => {
      const response = await performRequest(url, fetchOptions, timeoutMs, retries, externalSignal);
      if (cacheKey && cacheableResponse(response, method, fetchOptions)) {
        try {
          const body = await response.clone().text();
          if (body.length <= 1_000_000) {
            cache.set(cacheKey, {
              body,
              status: response.status,
              statusText: response.statusText,
              headers: [...response.headers.entries()],
              savedAt: Date.now(),
            });
          }
        } catch { /* The original Response remains readable and is returned below. */ }
      }
      return response;
    };

    if (canShare && cacheKey) {
      const promise = run().finally(() => inFlight.delete(cacheKey));
      inFlight.set(cacheKey, promise);
      return (await promise).clone();
    }

    return run();
  }

  function clearCache() { cache.clear(); }
  function resetDiagnostics() {
    Object.assign(diagnostics, { ok: 0, failed: 0, limited: 0, timedOut: 0, cached: 0, deduplicated: 0, retried: 0 });
    notify();
  }

  return { fetch: request, diagnostics, clearCache, resetDiagnostics };
}


/** Same-origin client for the optional Python full-scan API. */
export function createLocalScannerClient({ getPageUrl = () => window.location.href } = {}) {
  const apiUrl = (path) => new URL(`/api/${String(path).replace(/^\/+/, '')}`, new URL(getPageUrl()).origin);

  async function readJson(response, fallbackMessage) {
    const contentType = response.headers.get('content-type') || '';
    const payload = /application\/json/i.test(contentType) ? await response.json().catch(() => ({})) : {};
    if (!response.ok) {
      if (response.status === 404) throw new Error('The full-scan API is not running here. Start it with: python3 backend.py (not python3 -m http.server).');
      throw new Error(payload.error || `${fallbackMessage} (HTTP ${response.status})`);
    }
    return payload;
  }

  async function request(path, options = {}, timeoutMs = 8_000) {
    const controller = new AbortController();
    const externalSignal = options.signal;
    const forwardAbort = () => controller.abort(externalSignal?.reason);
    if (externalSignal?.aborted) forwardAbort();
    else externalSignal?.addEventListener('abort', forwardAbort, { once: true });
    const timer = setTimeout(() => controller.abort(new DOMException('API request timed out', 'TimeoutError')), timeoutMs);
    try {
      const { signal: _ignoredSignal, ...fetchOptions } = options;
      return await fetch(apiUrl(path), {
        cache: 'no-store', credentials: 'same-origin', ...fetchOptions, signal: controller.signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError' || error?.name === 'TimeoutError') throw new Error('The local scan API did not respond in time. Check that backend.py is running.');
      throw error;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', forwardAbort);
    }
  }

  return {
    async health() { return readJson(await request('health'), 'Local scanner health check failed'); },
    async docs() { return readJson(await request('docs'), 'Could not load local scan API documentation'); },
    async start(username, { authorized = false, signal } = {}) {
      if (authorized !== true) throw new Error('Confirm permission before starting a scan.');
      const response = await request('public-scan/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, authorized: true }), signal,
      }, 12_000);
      return readJson(response, 'Full public scan start failed');
    },
    async status(jobId, { signal } = {}) {
      return readJson(await request(`public-scan/status?id=${encodeURIComponent(jobId)}`, { signal }, 8_000), 'Full public scan status check failed');
    },
  };
}
