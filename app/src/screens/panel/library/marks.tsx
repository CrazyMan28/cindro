/** Small marks the Library's rows and cards share. Decorative: the words beside them carry the meaning. */
import * as l from "./library.css";

/** Points right; turns down when its disclosure is open (library.css `chevron`). */
export function Chevron() {
  return (
    <svg className={l.chevron} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

/** A pin, for what's kept on top. */
export function Pin() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 17v5M8 3h8l-1 6 3 4H6l3-4z" />
    </svg>
  );
}
