import { useRef, useState, type FormEvent } from "react";
import { StepHeading } from "./common";
import { ApiError } from "./store";

function problem(error: unknown) {
  const status = error instanceof ApiError ? error.status : null;
  if (status === 401) return "That email or password is wrong";
  if (status === 0) return "Can't reach the server. Check your connection and try again.";
  if (status === 503) return "Sign-in is unavailable because the database is down. Try again shortly.";
  return "Couldn't sign in. Try again.";
}

export function SignIn({ notice, onSubmit, onBack }: {
  notice: string;
  onSubmit: (email: string, password: string) => Promise<void>;
  onBack: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const noEmail = tried && !email.trim();
  const noPassword = tried && !password;
  const [failure, setFailure] = useState("");
  const busy = useRef(false);
  const [sending, setSending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    const empty = !email.trim() ? "email" : !password ? "password" : null;
    if (empty) {
      (event.currentTarget.elements.namedItem(empty) as HTMLInputElement).focus();
      return;
    }
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setFailure("");
    try {
      await onSubmit(email.trim(), password);
    } catch (error) {
      setFailure(problem(error));
    }
    busy.current = false;
    setSending(false);
  }

  return (
    <form noValidate onSubmit={submit}>
      <StepHeading>Sign in</StepHeading>
      {notice && <p className="alert notice" role="alert">{notice}</p>}
      <div className="field">
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="username" value={email}
          aria-invalid={noEmail} aria-describedby={noEmail ? "email-error" : undefined}
          onChange={(e) => setEmail(e.target.value)} />
        {noEmail && <p id="email-error" className="error">Enter your email</p>}
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" value={password}
          aria-invalid={noPassword} aria-describedby={noPassword ? "password-error" : undefined}
          onChange={(e) => setPassword(e.target.value)} />
        {noPassword && <p id="password-error" className="error">Enter your password</p>}
      </div>
      <div className="actions">
        {failure && <p className="error" role="alert">{failure}</p>}
        <button type="submit" className="primary" aria-disabled={sending}>
          {sending ? "Signing in…" : "Sign in"}
        </button>
        <button type="button" className="link" onClick={onBack}>Back to map</button>
      </div>
    </form>
  );
}
