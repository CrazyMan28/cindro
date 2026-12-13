/**
 * Visual stories for the ui/ primitives (F02). Built only into the test bundle
 * (VITE_GALLERY=1) and opened with `/?gallery`.
 */
import type { ReactNode } from "react";
import { AskCindro } from "../ui/AskCindro";
import { Button } from "../ui/Button";
import { CommitButton } from "../ui/CommitButton";
import { CopyButton } from "../ui/CopyButton";
import { EmptyState } from "../ui/EmptyState";
import { ErrorState } from "../ui/ErrorState";
import { HoldButton } from "../ui/HoldButton";
import { HostOnlyNote } from "../ui/HostOnlyNote";
import { IntentChip } from "../ui/IntentChip";
import { NextLane } from "../ui/NextLane";
import { ReceiptPill } from "../ui/ReceiptPill";
import { Skeleton } from "../ui/Skeleton";
import { Toggle3 } from "../ui/Toggle3";
import * as g from "./gallery.css";

const noop = () => undefined;

function Story({ name, children }: { name: string; children: ReactNode }) {
  const id = `story-${name}`;
  return (
    <section aria-labelledby={id} className={g.story}>
      <h2 id={id} className={g.storyTitle}>
        {name}
      </h2>
      <div className={g.row}>{children}</div>
    </section>
  );
}

export function Gallery() {
  return (
    <main className={g.page}>
      <h1 className={g.title}>Primitives</h1>
      <Story name="Button">
        <Button variant="primary" onClick={noop}>Approve</Button>
        <Button onClick={noop}>Later</Button>
        <Button variant="quiet" onClick={noop}>More</Button>
        <Button variant="danger" onClick={noop}>Revoke</Button>
        <Button variant="primary" footnote="Opens your browser to sign in" onClick={noop}>Sign in</Button>
      </Story>
      <Story name="CommitButton">
        <CommitButton inline effect="stop 3 tasks, pause 2 routines, deny 1 pending OK" onClick={noop}>
          Stop everything
        </CommitButton>
      </Story>
      <Story name="HoldButton">
        <HoldButton onHold={noop}>STOP</HoldButton>
      </Story>
      <Story name="Toggle3">
        <Toggle3 label="Files" value="off" onChange={noop} />
        <Toggle3 label="Isolated desktop" value="on" onChange={noop} />
        <Toggle3 label="Your real screen" value="pending" onChange={noop} />
      </Story>
      <Story name="EmptyState">
        <EmptyState title="Only your executive so far" action={{ label: "Hire a bot", onClick: noop }} />
      </Story>
      <Story name="ErrorState">
        <ErrorState what="Couldn't load your bots" why="cindro-core isn't reachable" action={{ label: "Retry", onClick: noop }} />
      </Story>
      <Story name="Skeleton">
        <Skeleton loading lines={3} onRetry={noop}>{null}</Skeleton>
      </Story>
      <Story name="NextLane">
        <NextLane
          label="Pair your phone"
          steps={[
            { id: "a", label: "Install the app", state: "done" },
            { id: "b", label: "Scan the code", state: "current", fix: { label: "Show a new code", onClick: noop } },
            { id: "c", label: "Try a fingerprint", state: "next" },
          ]}
        />
      </Story>
      <Story name="CopyButton">
        <CopyButton text="Hello" />
      </Story>
      <Story name="ReceiptPill">
        <ReceiptPill tone="done" parts={["Approved once", "by your phone", "10:42"]} />
        <ReceiptPill tone="stopped" parts={["Stopped"]} />
        <ReceiptPill tone="failed" parts={["Didn't start"]} />
      </Story>
      <Story name="HostOnlyNote">
        <HostOnlyNote />
      </Story>
      <Story name="IntentChip">
        <IntentChip label="Open phone setup card" onOpen={noop} />
      </Story>
      <Story name="AskCindro">
        <AskCindro panel="Permissions" onAsk={noop} />
      </Story>
    </main>
  );
}
