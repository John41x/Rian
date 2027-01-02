import { useState, type FormEvent } from "react";
import { StepHeading } from "./common";

export function SignIn({ onSubmit, onBack }: {
  onSubmit: (email: string, password: string) => void;
  onBack: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const noEmail = tried && !email.trim();
  const noPassword = tried && !password;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    const empty = !email.trim() ? "email" : !password ? "password" : null;
    if (empty) (event.currentTarget.elements.namedItem(empty) as HTMLInputElement).focus();
    else onSubmit(email.trim(), password);
  }

  return (
    <form noValidate onSubmit={submit}>
      <StepHeading>Sign in</StepHeading>
      <div className="field">
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="off" value={email}
          aria-invalid={noEmail} aria-describedby={noEmail ? "email-error" : undefined}
          onChange={(e) => setEmail(e.target.value)} />
        {noEmail && <p id="email-error" className="error">Enter your email</p>}
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete="off" value={password}
          aria-invalid={noPassword} aria-describedby={noPassword ? "password-error" : undefined}
          onChange={(e) => setPassword(e.target.value)} />
        {noPassword && <p id="password-error" className="error">Enter your password</p>}
      </div>
      <div className="actions">
        <button type="submit" className="primary">Sign in</button>
        <button type="button" className="link" onClick={onBack}>Back to map</button>
      </div>
    </form>
  );
}
