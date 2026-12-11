import { useState } from "react";
import { clearRejected, flush, rejectedJobs, useSync } from "../offline";
import { fmtDate } from "../format";

/** One line under the top bar, only when there is something to say. */
export default function SyncBar() {
  const s = useSync();
  const [open, setOpen] = useState<string[] | null>(null);
  const offline = !s.online;
  if (!offline && s.pending === 0 && s.rejected === 0) return null;

  const showRejected = async () => setOpen((await rejectedJobs()).map((j) => `${j.method} ${j.path}: ${j.error ?? "refused"}`));
  return (
    <div className="syncbar" role="status">
      <span>
        {offline ? "Can’t reach your laptop. " : ""}
        {offline && s.cachedAt ? `Showing what was saved ${fmtDate(s.cachedAt)}. ` : ""}
        {s.pending > 0 ? `${s.pending} waiting to sync.` : offline ? "Nothing waiting to sync." : ""}
        {s.rejected > 0 ? ` ${s.rejected} refused by the laptop.` : ""}
      </span>
      {s.pending > 0 && !s.syncing && (
        <button type="button" onClick={() => void flush()}>
          Try now
        </button>
      )}
      {s.rejected > 0 && (
        <button type="button" onClick={showRejected}>
          See
        </button>
      )}
      {open && (
        <div className="syncbar-list">
          {open.map((l, i) => <div key={i}>{l}</div>)}
          <button type="button" onClick={() => { void clearRejected(); setOpen(null); }}>Dismiss</button>
        </div>
      )}
    </div>
  );
}
