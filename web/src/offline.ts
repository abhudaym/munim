// Phone support: the pairing token, a fetch that carries it, a queue for writes made without the
// laptop, and a small store the UI reads ("offline", "2 waiting to sync", "saved data from 3pm").
import { useSyncExternalStore } from "react";

const TOKEN_KEY = "munim.token";

export const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY) ?? ""; } catch { return ""; }
};
export const setToken = (t: string) => {
  try { localStorage.setItem(TOKEN_KEY, t); } catch { /* ignore */ }
  set({ unauthorised: false });
  void flush();
};

/** "#pair=TOKEN" is how `munim phone` hands the token to the phone. Take it and clear the address bar. */
export function takePairingLink() {
  const m = /[#&]pair=([^&]+)/.exec(window.location.hash);
  if (!m) return;
  setToken(decodeURIComponent(m[1]));
  history.replaceState(null, "", window.location.pathname + "#overview");
}

// ---------- state ----------
type State = { online: boolean; pending: number; rejected: number; cachedAt: string | null; unauthorised: boolean; syncing: boolean };
let state: State = { online: navigator.onLine, pending: 0, rejected: 0, cachedAt: null, unauthorised: false, syncing: false };
const listeners = new Set<() => void>();
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export const useSync = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => state);

// ---------- fetch ----------
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(path, { ...init, headers });
  if (res.status === 401) set({ unauthorised: true });
  const cachedAt = res.headers.get("x-munim-cached-at");
  if (cachedAt) set({ cachedAt, online: false });
  else if (res.ok && path.startsWith("/api/") && state.cachedAt) set({ cachedAt: null, online: true });
  return res;
}

// ---------- queue (IndexedDB) ----------
type Job = { id: string; method: string; path: string; body: string | null; created: string; error?: string };
const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("munim", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("queue", { keyPath: "id" });
      req.result.createObjectStore("rejected", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const run = async <T,>(store: "queue" | "rejected", mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const r = fn(tx.objectStore(store));
    tx.oncomplete = () => { db.close(); resolve(r.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
};
const all = async (store: "queue" | "rejected") =>
  ((await run<Job[]>(store, "readonly", (s) => s.getAll())) ?? []).sort((a, b) => a.created.localeCompare(b.created));

async function refreshCounts() {
  try {
    set({ pending: (await all("queue")).length, rejected: (await all("rejected")).length });
  } catch { /* IndexedDB unavailable: the queue just stays empty */ }
}

/**
 * Send a write. If the laptop can't be reached, keep it on the phone and send it later.
 * Every write carries an Idempotency-Key, so a retry after a dropped connection never saves it twice.
 */
export async function mutate<T = unknown>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<{ queued: false; data: T } | { queued: true }> {
  const job: Job = {
    id: crypto.randomUUID(), method, path, body: body === undefined ? null : JSON.stringify(body), created: new Date().toISOString(),
  };
  try {
    const res = await send(job);
    if (!res.ok) throw new Error(await detail(res));
    return { queued: false, data: (res.status === 204 ? undefined : await res.json()) as T };
  } catch (err) {
    if (!(err instanceof TypeError)) throw err; // a real answer from the server (validation etc.) is not a network failure
    await run("queue", "readwrite", (s) => s.put(job));
    await refreshCounts();
    set({ online: false });
    return { queued: true };
  }
}

const send = (job: Job) =>
  apiFetch(job.path, {
    method: job.method,
    headers: { "Idempotency-Key": job.id, ...(job.body ? { "Content-Type": "application/json" } : {}) },
    body: job.body,
  });
const detail = async (res: Response) => {
  try { const b = await res.json(); if (typeof b.detail === "string") return b.detail; } catch { /* use status */ }
  return `${res.status} ${res.statusText}`;
};

let flushing = false;
/** Send everything waiting, oldest first. Stops at the first network failure and tries again later. */
export async function flush() {
  if (flushing) return;
  flushing = true;
  set({ syncing: true });
  try {
    for (const job of await all("queue")) {
      let res: Response;
      try { res = await send(job); } catch { set({ online: false }); break; }
      if (res.status === 401) break;
      if (res.ok || res.status < 400 || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)) {
        if (!res.ok) {
          const error = await detail(res);
          await run("rejected", "readwrite", (s) => s.put({ ...job, error })).catch(() => undefined);
        }
        await run("queue", "readwrite", (s) => s.delete(job.id));
        set({ online: true });
      } else break; // 5xx, 408, 429: try later
    }
  } finally {
    flushing = false;
    set({ syncing: false });
    await refreshCounts();
  }
}

export const rejectedJobs = () => all("rejected");
export const clearRejected = async () => { await run("rejected", "readwrite", (s) => s.clear()); await refreshCounts(); };

/** Call once at start-up. */
export function startSync() {
  takePairingLink();
  void refreshCounts().then(flush);
  window.addEventListener("online", () => { set({ online: true }); void flush(); });
  window.addEventListener("offline", () => set({ online: false }));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void flush(); });
  setInterval(() => { if (state.pending > 0) void flush(); }, 30_000);
}
