import { useState } from "react";
import { setToken } from "../offline";

/** Shown when the laptop answers "who are you?". The normal route is the link from `munim phone`. */
export default function Pair() {
  const [text, setText] = useState("");
  return (
    <div className="pair">
      <div className="card">
        <h1>Connect to Munim</h1>
        <p className="muted">
          This device isn’t paired with your laptop yet. On the laptop, run <code>munim phone</code> and open the link it prints. Or paste
          the token here.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) { setToken(text.trim()); location.reload(); }
          }}
        >
          <label htmlFor="tok" className="sr">Pairing token</label>
          <input id="tok" type="password" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} placeholder="Pairing token" />
          <button className="btn primary" type="submit">Connect</button>
        </form>
      </div>
    </div>
  );
}
