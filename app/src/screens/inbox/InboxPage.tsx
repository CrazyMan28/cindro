/**
 * The Inbox (S09, DESIGN §6.8): three segments as links (the URL says which), Needs you counting
 * what waits; each segment lists its rows with filters. A row the URL names pulses (#10).
 */
import { getRouteApi, Link } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { inbox as t, pages } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { INBOX_SEGMENTS, type InboxSegment } from "../../routes/search";
import { Page, Ready } from "../../routes/pages";
import { useDropCapture } from "../../services/inbox";
import { useNeedsYou } from "../../shell/hooks";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { Messages } from "./Messages";
import { NeedsYou } from "./NeedsYou";
import { Updates } from "./Updates";
import * as s from "./inbox.css";

const route = getRouteApi("/inbox/$segment");

function Segments() {
  const waiting = useNeedsYou();
  const still = useReducedMotion();
  return (
    <nav aria-label={t.nav} className={s.segments}>
      {INBOX_SEGMENTS.map((seg) => (
        <Link key={seg} to="/inbox/$segment" params={{ segment: seg }} search={{}} className={s.segment} {...(seg === "needs-you" && waiting > 0 ? { "aria-label": t.waiting(waiting) } : {})}>
          {({ isActive }) => (
            <>
              {isActive && <m.span layoutId="inbox-seg" className={s.segPill} data-seg-pill="" transition={reduced(motion.card, still)} />}
              <span className={s.segLabel}>
                {t.segment[seg]}
                {seg === "needs-you" && waiting > 0 && <span className={s.count} aria-hidden="true">{String(waiting)}</span>}
              </span>
            </>
          )}
        </Link>
      ))}
    </nav>
  );
}

export function InboxPage() {
  const { segment } = route.useParams();
  const seg = segment as InboxSegment;
  const drop = useDropCapture();
  return (
    <div className={s.dropPage} data-over={drop.over ? "true" : "false"} {...drop.handlers}>
      <Page title={pages.inbox.title} lede={pages.inbox.segments[seg]}>
        <Segments />
        <Ready>{seg === "needs-you" ? <NeedsYou /> : seg === "updates" ? <Updates /> : <Messages key={seg} />}</Ready>
      </Page>
    </div>
  );
}
