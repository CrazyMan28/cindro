/**
 * Home · Team · Inbox (BRIEF §3), in the top bar or the bottom bar. The "you are here" pill
 * glides between tabs (a shared layout move); Inbox says how many things need you.
 */
import { Link } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { shell } from "../copy/strings";
import { motion } from "../design/motion";
import { useNeedsYou } from "./hooks";
import * as s from "./shell.css";

const ICONS = {
  home: "M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4v-5h-6v5H5a1 1 0 0 1-1-1z",
  team: "M8.5 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM3 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5m1-4.5c2.5 0 5 1.5 5 4.5",
  inbox: "M4 13h4l1.5 2.5h5L16 13h4M5 6h14l1 7v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5z",
} as const;

function Icon({ d }: { d: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function NavLinks({ bar }: { bar: "top" | "bottom" }) {
  const needs = useNeedsYou();
  const cls = bar === "top" ? s.navLink : s.navLinkBottom;
  const top = bar === "top";
  const items = [
    { key: "home", to: "/home", label: shell.home, name: shell.home },
    { key: "team", to: "/team", label: shell.team, name: shell.team },
    { key: "inbox", to: "/inbox", label: shell.inbox, name: needs > 0 ? shell.inboxNeedsYou(needs) : shell.inbox },
  ] as const;
  return (
    <ul className={bar === "top" ? s.navList : s.navListBottom}>
      {items.map((it) => (
        <li key={it.key} className={bar === "bottom" ? s.navItemBottom : undefined}>
          <Link to={it.to} className={cls} aria-label={it.name} activeOptions={{ includeSearch: false }}>
            {({ isActive }) =>
              top ? (
                <>
                  {isActive && <m.span layoutId="nav-active" className={s.navActive} transition={motion.card} />}
                  <span className={s.navLabel}>{it.label}</span>
                  {it.key === "inbox" && needs > 0 && <span className={s.badge} aria-hidden="true">{needs}</span>}
                </>
              ) : (
                <>
                  <Icon d={ICONS[it.key]} />
                  <span className={s.navLabel}>{it.label}</span>
                  {isActive ? <m.span layoutId="nav-active-bottom" className={s.navDot} transition={motion.card} /> : <span className={s.navDotSpace} />}
                  {it.key === "inbox" && needs > 0 && <span className={s.badgeBottom} aria-hidden="true">{needs}</span>}
                </>
              )
            }
          </Link>
        </li>
      ))}
    </ul>
  );
}
