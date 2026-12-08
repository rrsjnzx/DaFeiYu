// Private implementation helper, not a model-callable URL or tool API.
export class ConnectionError extends Error {
  code: string;
  constructor(code: string) { super(code); this.name = 'ConnectionError'; this.code = code; }
}

export function parseJson(text: string): any {
  // Node 24 supplies the original numeric token; never round a message ID.
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''), (_key: string, value: unknown, context?: { source?: string }) => {
      const source = context?.source;
      if (typeof value === 'number' && !Number.isSafeInteger(value) && typeof source === 'string' && /^-?\d+$/.test(source)) {
        return source;
      }
      return value;
    });
  } catch { throw new ConnectionError('invalid_json'); }
}

export function object(value: any): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConnectionError('unexpected_schema');
  return value;
}

export function id(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value === 'string' && /^\d+$/.test(value)) return value;
  throw new ConnectionError('invalid_identifier');
}

export function limit(value: number, max = 20): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new ConnectionError('invalid_limit');
  return value;
}

export type ReadOptions = {
  origins: string[];
  headers?: Record<string, string>;
  maxRequests?: number;
  timeoutMs?: number;
  maxBytes?: number;
  fetcher?: typeof fetch;
};

export class ReadTransport {
  #options: ReadOptions;
  #requests = 0;
  #bytes = 0;
  #controller = new AbortController();
  constructor(options: ReadOptions) {
    const max = options.maxRequests ?? 12;
    if (!Number.isSafeInteger(max) || max < 1 || max > 100) throw new ConnectionError('invalid_budget');
    this.#options = { timeoutMs: 15_000, maxBytes: 2_000_000, ...options, maxRequests: max };
  }
  get usage() { return { requests: this.#requests, bytes: this.#bytes, retries: 0 }; }
  stop() { this.#controller.abort(); }
  async text(url: URL): Promise<string> {
    if (url.protocol !== 'https:' || !this.#options.origins.includes(url.origin) || url.username || url.password) {
      throw new ConnectionError('destination_not_allowed');
    }
    if (this.#controller.signal.aborted) throw new ConnectionError('stopped');
    if (this.#requests >= this.#options.maxRequests!) throw new ConnectionError('request_budget_exhausted');
    this.#requests++;
    const signal = AbortSignal.any([this.#controller.signal, AbortSignal.timeout(this.#options.timeoutMs!)]);
    try {
      const response = await (this.#options.fetcher ?? fetch)(url, {
        method: 'GET', redirect: 'error', signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36', ...this.#options.headers },
      });
      if (!response.ok) { await response.body?.cancel(); throw new ConnectionError(`http_${response.status}`); }
      if (!response.body) throw new ConnectionError('empty_response');
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          this.#bytes += value.length;
          if (size > this.#options.maxBytes!) throw new ConnectionError('response_too_large');
          chunks.push(value);
        }
      } finally { await reader.cancel(); }
      return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    } catch (error) {
      if (error instanceof ConnectionError) throw error;
      // Error text from fetch can contain URLs; credentials and response bodies never leave here.
      throw new ConnectionError(signal.aborted ? 'stopped_or_timed_out' : 'transport_failed');
    }
  }
  async json(url: URL) { return object(parseJson(await this.text(url))); }
}
