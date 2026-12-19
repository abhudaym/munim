import { useEffect, useState } from "react";
import { photoUrl } from "../photos";

/** A photo from Places. Shows a soft block until it arrives. */
export default function Photo({ src, className, alt = "", style }: { src: string; className?: string; alt?: string; style?: React.CSSProperties }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let dead = false;
    setUrl(null);
    photoUrl(src).then((u) => { if (!dead) setUrl(u); }).catch(() => undefined);
    return () => { dead = true; };
  }, [src]);
  return url ? <img className={className} src={url} alt={alt} style={style} /> : <div className={`${className ?? ""} photo-wait`} style={style} aria-hidden="true" />;
}
