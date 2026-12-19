import { apiFetch } from "./offline";

/** Pictures need the pairing token, so plain <img src> won't do. Fetch once, keep the blob URL for the session. */
const cache = new Map<string, Promise<string>>();
export function photoUrl(src: string): Promise<string> {
  let p = cache.get(src);
  if (!p) {
    p = apiFetch(src).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status))))).then((b) => URL.createObjectURL(b));
    p.catch(() => cache.delete(src));
    cache.set(src, p);
  }
  return p;
}
