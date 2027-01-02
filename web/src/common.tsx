// Small pieces shared by the panel's screens.

import { useEffect, useRef, useState } from "react";

// A new step's heading takes focus, so keyboard and screen reader users follow along.
export function StepHeading({ children }: { children: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return <h1 ref={heading} tabIndex={-1}>{children}</h1>;
}

export function Header({ title, sub, email, onSignIn, onSignOut }: {
  title: string;
  sub?: string;
  email: string | undefined;
  onSignIn: () => void;
  onSignOut: () => void;
}) {
  return (
    <header>
      {email && (
        <div className="account">
          <span className="small" title={email}>{email}</span>
          <button id="sign-out" type="button" className="link" onClick={onSignOut}>Sign out</button>
        </div>
      )}
      <div className="title">
        <div>
          <h1>{title}</h1>
          {sub && <p className="small">{sub}</p>}
        </div>
        {!email && <button id="sign-in" type="button" className="link" onClick={onSignIn}>Sign in</button>}
      </div>
    </header>
  );
}

// Cancel asks first only when there is typing to lose.
export function Cancel({ typed, what = "report", onCancel }: {
  typed: boolean;
  what?: string;
  onCancel: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  // Focus follows the question, and comes back to Cancel when it is dismissed.
  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (asked.current) cancel.current?.focus();
    asked.current = asking;
  }, [asking]);

  if (!asking) {
    return (
      <button ref={cancel} type="button" className="link" onClick={() => (typed ? setAsking(true) : onCancel())}>
        Cancel
      </button>
    );
  }
  return (
    <div className="confirm" role="group" aria-label={`Discard this ${what}?`}>
      <p>{`Discard this ${what}?`}</p>
      <button ref={keep} type="button" className="secondary" onClick={() => setAsking(false)}>Keep it</button>
      <button type="button" className="secondary" onClick={onCancel}>Discard</button>
    </div>
  );
}
