// Joining a search: the code, a name, then leave to use the location.

import { useEffect, useState } from "react";
import { JOIN_CODE } from "../examples";
import { go } from "../route";
import { Primary, Screen } from "./parts";

const KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");

export function Code() {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const type = (key: string) => {
    setCode((c) => (key === "Backspace" ? c.slice(0, -1) : (c + key).slice(0, 6)));
    setError("");
  };
  useEffect(() => {
    const pressed = (e: KeyboardEvent) => {
      const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      if (!e.metaKey && !e.ctrlKey && (KEYS.includes(key) || key === "Backspace")) type(key);
    };
    addEventListener("keydown", pressed);
    return () => removeEventListener("keydown", pressed);
  }, []);

  return (
    <Screen back="index" title="Enter the code" actions={
      <div className="pair">
        <button type="button" className="plain" onClick={() => type("Backspace")}>Delete</button>
        <Primary onClick={() => (code === JOIN_CODE ? go("join/name")
          : setError(code.length < 6 ? "The code has six characters." : "No search has that code. Check with the leader."))}>
          Join
        </Primary>
      </div>
    }>
      <p className="boxes" aria-label={code ? `Code so far: ${code.split("").join(" ")}` : "No code yet"}>
        {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className={i === code.length ? "next" : ""}>{code[i]}</span>)}
      </p>
      <p className="error" role="alert">{error}</p>
      <div className="keys">
        {KEYS.map((key) => <button key={key} type="button" onClick={() => type(key)}>{key}</button>)}
      </div>
    </Screen>
  );
}

export function Name({ name, setName }: { name: string; setName: (name: string) => void }) {
  const [error, setError] = useState("");
  const next = () => (name.trim() ? go("join/location") : setError("Enter your name so the leader knows who you are."));
  return (
    <Screen back="join" title="Your name" actions={<Primary onClick={next}>Next</Primary>}>
      <input aria-label="Your name" autoComplete="name" maxLength={40} value={name} onChange={(e) => { setName(e.target.value); setError(""); }}
        onKeyDown={(e) => e.key === "Enter" && next()} />
      <p className="error" role="alert">{error}</p>
    </Screen>
  );
}

export function Location() {
  return (
    <Screen back="join/name" title="Share your location"
      actions={<Primary onClick={() => go("wait")}>Allow location</Primary>}>
      <p className="lead">Rian uses your location to show where you are and to record the ground you have searched.</p>
    </Screen>
  );
}
