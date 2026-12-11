import { useEffect, useState } from "react";
import { apiFetch } from "../offline";

/** <img> can't send the pairing token, so fetch the picture ourselves and show it from memory. */
export default function AuthImg({ src, ...rest }: { src: string } & React.ImgHTMLAttributes<HTMLImageElement>) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null;
    let dead = false;
    apiFetch(src)
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => { if (!dead) { made = URL.createObjectURL(b); setUrl(made); } })
      .catch(() => undefined);
    return () => { dead = true; if (made) URL.revokeObjectURL(made); };
  }, [src]);
  return url ? <img {...rest} src={url} /> : <div className={rest.className} aria-hidden="true" />;
}
