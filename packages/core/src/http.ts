import { AgriDataError } from "./types.js";

const store = new Map<string, { exp: number; val: unknown }>();

export function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.val as T);
  return fn().then((val) => {
    store.set(key, { exp: Date.now() + ttlMs, val });
    return val;
  });
}

export async function fetchJson<T>(url: string, opts: { headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 10_000);
  try {
    const res = await fetch(url, { headers: opts.headers, signal: ctrl.signal });
    if (!res.ok) {
      throw new AgriDataError(
        `Upstream API returned ${res.status} for ${new URL(url).host}.`,
        res.status === 429 ? "Rate limited — retry in a minute." : "Check parameters and try again."
      );
    }
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof AgriDataError) throw e;
    if ((e as Error).name === "AbortError") {
      throw new AgriDataError(`Request to ${new URL(url).host} timed out.`, "The data source may be slow; retry shortly.");
    }
    throw new AgriDataError(`Network error reaching ${new URL(url).host}: ${(e as Error).message}`);
  } finally {
    clearTimeout(t);
  }
}

/** Identifying User-Agent required by api.met.no terms. Override contact via AGRIBRAIN_CONTACT env. */
export function userAgent(): string {
  const contact = process.env.AGRIBRAIN_CONTACT ?? "https://github.com/ask-oli/agribrain";
  return `agribrain/0.1.1 (${contact})`;
}
