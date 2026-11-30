import type { ReactNode } from 'react';

/** Hover / focus tooltip. Works with keyboard focus on the wrapped control. */
export function Tip({ text, children, side = 'top', wide = false }: { text: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left'; wide?: boolean }) {
  if (!text) return <>{children}</>;
  return (
    <span className={`tip tip-${side}`}>
      {children}
      <span role="tooltip" className={`tip-body${wide ? ' tip-wide' : ''}`}>
        {text}
      </span>
    </span>
  );
}
