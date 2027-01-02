// What every phone screen is made of.

import type { ReactNode } from "react";
import { StepHeading } from "../../src/common";
import { go } from "../route";

export const Back = ({ to }: { to: string }) =>
  <button type="button" className="back" onClick={() => go(to)}>Back</button>;

interface Props { back: string; title: string; children?: ReactNode; actions?: ReactNode }

export function Screen({ back, title, children, actions }: Props) {
  return (
    <>
      <div className="screen">
        {/* The index page is not a hash, so the first screen links out to it. */}
        {back === "index" ? <a className="back" href="./index.html">Back</a> : <Back to={back} />}
        <StepHeading>{title}</StepHeading>
        {children}
      </div>
      {actions && <footer>{actions}</footer>}
    </>
  );
}

export const Primary = ({ children, onClick }: { children: ReactNode; onClick: () => void }) =>
  <button type="button" className="go" onClick={onClick}>{children}</button>;

export function Choices({ list, onChoose }: { list: [string, string, string?][]; onChoose: (value: string) => void }) {
  return (
    <div className="choices">
      {list.map(([value, title, words]) => (
        <button key={value} type="button" onClick={() => onChoose(value)}>
          <strong>{title}</strong>
          {words && <span>{words}</span>}
        </button>
      ))}
    </div>
  );
}
