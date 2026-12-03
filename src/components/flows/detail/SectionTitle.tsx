import React from "react";
import { InfoHint } from "../../ui/InfoHint";

/** A detail-page section heading: the title, its explanation in a "?" hint, and data beside it. */
export const H2: React.FC<{ children: React.ReactNode; hint?: React.ReactNode; meta?: React.ReactNode; small?: boolean; hintWidth?: number; actions?: React.ReactNode }> = ({
  children,
  hint,
  meta,
  small,
  hintWidth = 300,
  actions,
}) => (
  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
    <h2 className={small ? "text-body font-semibold text-fg" : "text-title text-fg"}>{children}</h2>
    {hint && (
      <InfoHint title={typeof children === "string" ? children : undefined} width={hintWidth}>
        {hint}
      </InfoHint>
    )}
    {meta && <span className="min-w-0 text-secondary tabular-nums text-fg-meta">{meta}</span>}
    {actions && <span className="ml-auto flex shrink-0 items-center gap-1.5">{actions}</span>}
  </div>
);
