/**
 * S06 cards are pure (DESIGN §5 CardRegistry): props in, handlers in. Plain words in Simple (no
 * ids, no JSON); the technical detail only in Detailed; scopes only the card offers.
 *
 * S04 chat cards: pure too (ARCHITECTURE §6.3, no fetching inside a card). The thread hands an
 * attachment its picture; an image still on its way keeps its box so nothing jumps.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Approval, Question } from "../store/ingest";
import { ApprovalCard } from "./ApprovalCard";
import { AttachmentCard } from "./AttachmentCard";
import { DiffCard } from "./DiffCard";
import { FileOfferCard } from "./FileOfferCard";
import { GhostApprovalCard, GhostQuestionCard } from "./GhostCards";
import { NoticeCard } from "./NoticeCard";
import { QuestionCard } from "./QuestionCard";

const approval = (over: Partial<Approval> = {}): Approval => ({
  approval_id: "ask-9ce1b37b98f9bcc2",
  session_id: "",
  question: "Let Cindro work on its own: \"Evening tidy\" (every 1440 min: Tidy notes.)?",
  risk: "high",
  kind: "standing_order",
  seenAt: 1,
  card: {
    title: "you wants to order activate",
    why: "Cindro will start this work on its own, on a schedule, until you pause it.",
    what: "proactive.order.activate",
    target: "order:ord_b8c33b371d7f3fe1",
    rule_ids: ["FAIL-CLOSED"],
    risk: "high",
    safer: ["Do a dry run and show me the result first"],
    detail: { kind: "args", text: "{\n  \"title\": \"Evening tidy\"\n}" },
    choices: ["once", "deny"],
  },
  challenge: { scopes: ["once"] },
  ...over,
});
const idle = { phase: "idle" as const };
const noop = () => undefined;
afterEach(() => { vi.useRealTimers(); });
/** Hold-to-approve (BRIEF §4): the full 600 ms. */
function hold(b: HTMLElement) {
  vi.useFakeTimers();
  fireEvent.pointerDown(b);
  act(() => { vi.advanceTimersByTime(600); });
  fireEvent.pointerUp(b);
  vi.useRealTimers();
}

describe("ApprovalCard", () => {
  it("says it in plain words in Simple: who, what, why, the risk and what approving does; no ids or JSON", () => {
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={idle} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    const card = screen.getByRole("article", { name: "Cindro needs your OK" });
    expect(card).toHaveTextContent("Let Cindro work on its own");
    expect(card).toHaveTextContent("High risk");
    expect(card).toHaveTextContent("If you approve");
    expect(card).toHaveTextContent("A safer way: Do a dry run and show me the result first");
    expect(card.textContent).not.toMatch(/ask-9ce1|ord_b8c3|proactive\.order|FAIL-CLOSED|\{|you wants to/);
  });

  it("a standing order's preview says what approving starts; Core's Why, which repeats it, is left out", () => {
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={idle} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    const card = screen.getByRole("article", { name: "Cindro needs your OK" });
    expect(card).toHaveTextContent("If you approveCindro starts this on its own, each time it's due, until you pause it.");
    expect(card).not.toHaveTextContent("on a schedule");
    // Core's "every 1440 min" in plain words.
    expect(card).toHaveTextContent("(every day: Tidy notes.)");
  });

  it("another ask shows Core's Why and its safer way, and no made-up preview", () => {
    const a = approval({ kind: "tool", question: "Delete the old build folder?", card: { why: "It frees 2 GB.", safer: ["Move it to the bin"] } });
    render(<ApprovalCard approval={a} botName="Forge" detail="simple" flow={idle} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    const card = screen.getByRole("article", { name: "Forge needs your OK" });
    expect(card).toHaveTextContent("WhyIt frees 2 GB.");
    expect(card).toHaveTextContent("A safer way: Move it to the bin");
    expect(card).not.toHaveTextContent("If you approve");
  });

  it("a worker's ask says which task it comes from", () => {
    render(<ApprovalCard approval={approval({ job_id: "job_4", job_title: "Clean the build" })} botName="Forge" detail="simple" flow={idle} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    expect(screen.getByText("From Forge's task: Clean the build")).toBeInTheDocument();
  });

  it("shows the technical detail only in Detailed", () => {
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="detailed" flow={idle} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    const card = screen.getByRole("article", { name: "Cindro needs your OK" });
    expect(card).toHaveTextContent("proactive.order.activate");
    expect(card).toHaveTextContent("FAIL-CLOSED");
    expect(card).toHaveTextContent("\"title\": \"Evening tidy\"");
  });

  it("offers only the scopes Core offers, and approves with the one picked", () => {
    const onApprove = vi.fn();
    const a = approval({ challenge: { scopes: ["once", "task"] } });
    render(<ApprovalCard approval={a} botName="Forge" detail="simple" flow={idle} phoneHasKeys={false} onApprove={onApprove} onDeny={noop} />);
    const scopes = screen.getByRole("radiogroup", { name: "How long" });
    expect(within(scopes).getAllByRole("radio").map((r) => r.getAttribute("aria-label") ?? r.textContent)).toEqual(["Once", "For this task"]);
    fireEvent.click(within(scopes).getByRole("radio", { name: "For this task" }));
    hold(screen.getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledWith("task");
  });

  it("with one scope shows no picker and approves once", () => {
    const onApprove = vi.fn();
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={idle} phoneHasKeys={false} onApprove={onApprove} onDeny={noop} />);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onApprove).not.toHaveBeenCalled();
    hold(screen.getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledWith("once");
  });

  it("says the phone will ask for a fingerprint only when a phone can sign", () => {
    const { rerender } = render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={idle} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    expect(screen.queryByText("Your phone will ask for your fingerprint")).toBeNull();
    rerender(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={idle} phoneHasKeys onApprove={noop} onDeny={noop} />);
    const foot = screen.getByText("Your phone will ask for your fingerprint");
    // Its own line under the actions, so Approve and Deny… stay on one row.
    expect(foot.closest("[data-actions]")).toBeNull();
  });

  it("Deny… asks what to change, and the note is at most 8000 characters", () => {
    const onDeny = vi.fn();
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={idle} phoneHasKeys={false} onApprove={noop} onDeny={onDeny} />);
    fireEvent.click(screen.getByRole("button", { name: "Deny…" }));
    const note = screen.getByRole("textbox", { name: "Tell Cindro what to change" });
    fireEvent.change(note, { target: { value: "x".repeat(8001) } });
    expect(screen.getByRole("button", { name: "Deny" })).toBeDisabled();
    expect(screen.getByText("8001 / 8000")).toBeInTheDocument();
    expect(screen.getByText("1 over the limit")).toBeInTheDocument();
    fireEvent.change(note, { target: { value: "Not tonight" } });
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onDeny).toHaveBeenCalledWith("Not tonight");
  });

  it("while waiting for the phone, Approve becomes the Waiting for your phone pill", () => {
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={{ phase: "phone" }} phoneHasKeys onApprove={noop} onDeny={noop} />);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for your phone");
  });

  it("while a response is on its way, nothing can be pressed twice, and Approve says Sending…", () => {
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={{ phase: "sending", decision: "allow" }} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Deny…" })).toBeDisabled();
  });

  it("once Core took the answer, the actions become a Sent pill until Core resolves it", () => {
    render(<ApprovalCard approval={approval({ sent: { decision: "allow", scope: "once" } })} botName="Cindro" detail="simple" flow={{ phase: "sending", decision: "allow" }} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    expect(screen.getByRole("status")).toHaveTextContent("Sent");
    expect(screen.queryByRole("button", { name: /Approve|Deny/ })).toBeNull();
  });

  it("a refusal says why, with its one fix", () => {
    const onFix = vi.fn();
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={{ phase: "failed", error: "grant_unavailable" }} phoneHasKeys={false} onApprove={noop} onDeny={noop} onFix={onFix} />);
    expect(screen.getByRole("alert")).toHaveTextContent("This one can only be approved once.");
    fireEvent.click(screen.getByRole("button", { name: "Approve once" }));
    expect(onFix).toHaveBeenCalledWith("once");
  });
});

describe("QuestionCard", () => {
  const q: Question = { question_id: "q-1", session_id: "s_exec", question: "Which folder?", options: ["Downloads", "Desktop"], job_id: "job_1", title: "Tidy the downloads folder", seenAt: 1 };

  it("shows the question, the task it comes from and up to four options", () => {
    const onAnswer = vi.fn();
    render(<QuestionCard question={{ ...q, options: ["a", "b", "c", "d", "e"] }} botName="Forge" busy={false} onAnswer={onAnswer} />);
    const card = screen.getByRole("article", { name: "Forge asks" });
    expect(card).toHaveTextContent("Which folder?");
    expect(card).toHaveTextContent("From Forge's task: Tidy the downloads folder");
    expect(within(card).getAllByRole("button").filter((b) => ["a", "b", "c", "d", "e"].includes(b.textContent))).toHaveLength(4);
  });

  it("answers with an option or with typed words", () => {
    const onAnswer = vi.fn();
    render(<QuestionCard question={q} botName="Forge" busy={false} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole("button", { name: "Desktop" }));
    expect(onAnswer).toHaveBeenLastCalledWith("Desktop");
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer" }), { target: { value: "  the Music folder " } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onAnswer).toHaveBeenLastCalledWith("the Music folder");
  });

  it("can't send an empty answer or one over 2000 characters, nor twice while one is on its way", () => {
    const onAnswer = vi.fn();
    const { rerender } = render(<QuestionCard question={q} botName="Forge" busy={false} onAnswer={onAnswer} />);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer" }), { target: { value: "y".repeat(2001) } });
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    rerender(<QuestionCard question={q} botName="Forge" busy onAnswer={onAnswer} />);
    expect(screen.getByRole("button", { name: "Desktop" })).toBeDisabled();
  });
});

describe("QuestionCard layout", () => {
  it("stacks long options one per line", () => {
    const long: Question = { question_id: "q-2", session_id: "s", question: "Which?", options: ["Desktop and everything synced from the old laptop", "Downloads"], seenAt: 1 };
    render(<QuestionCard question={long} botName="Forge" busy={false} onAnswer={noop} face={<span data-testid="face" />} />);
    const card = screen.getByRole("article", { name: "Forge asks" });
    expect(card.querySelector("[data-long]")).not.toBeNull();
    expect(within(card).getByTestId("face")).toBeInTheDocument();
  });
});

describe("GhostCards", () => {
  it("read as on their way: busy, with their own words", () => {
    render(<><GhostApprovalCard botName="Forge" label="Delete the build folder" /><GhostQuestionCard botName="Forge" title="Tidy" /></>);
    expect(screen.getByRole("article", { name: "Forge needs your OK" })).toHaveTextContent("Checking if this needs your OK…");
    expect(screen.getByRole("article", { name: "Forge asks" })).toHaveTextContent("Getting the question ready…");
  });
});

describe("NoticeCard", () => {
  it("says the bot sent something this app can't show yet, with Copy details only in Detailed", () => {
    const { rerender } = render(<NoticeCard botName="Atlas" kind="hologram" payload={{ a: 1 }} detail="simple" title="Weather" />);
    expect(screen.getByText("Atlas sent something this app can't show yet")).toBeInTheDocument();
    expect(screen.getByText("Weather")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Copy/ })).toBeNull();
    rerender(<NoticeCard botName="Atlas" kind="hologram" payload={{ a: 1 }} detail="detailed" />);
    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
  });
});

describe("AttachmentCard", () => {
  it("shows the picture it is given, with its caption as the alt text", () => {
    render(<AttachmentCard name="shot.png" mime="image/png" size={2_048} caption="the screen" src="data:image/png;base64,AA==" />);
    const fig = screen.getByRole("figure", { name: "shot.png" });
    expect(fig.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,AA==");
    expect(screen.getByAltText("the screen")).toBeInTheDocument();
  });

  it("keeps an image's box while its picture is on its way", () => {
    render(<AttachmentCard name="shot.png" mime="image/png" size={2_048} caption={undefined} src={undefined} />);
    const fig = screen.getByRole("figure", { name: "shot.png" });
    expect(fig.querySelector("img")).toBeNull();
    expect(fig.querySelector("[data-placeholder]")).not.toBeNull();
  });

  it("gives a file that is not an image a file icon and no picture box", () => {
    render(<AttachmentCard name="report.pdf" mime="application/pdf" size={2_048} caption={undefined} src={undefined} />);
    const fig = screen.getByRole("figure", { name: "report.pdf" });
    expect(fig.querySelector("[data-placeholder]")).toBeNull();
    expect(fig.querySelector("svg[data-icon='file']")).not.toBeNull();
  });
});

describe("FileOfferCard", () => {
  it("has a file icon and one Save", () => {
    const onSave = vi.fn();
    render(<FileOfferCard name="build.zip" size={10} onSave={onSave} />);
    const fig = screen.getByRole("figure", { name: "build.zip" });
    expect(fig.querySelector("svg[data-icon='file']")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledOnce();
  });
});

describe("DiffCard", () => {
  it("keeps the file name visible: the folder is muted and shortened, the name never cut", () => {
    render(<DiffCard path="src/auth/session/refresh.test.ts" added={3} removed={1} lines={["@@", "+a"]} />);
    const fig = screen.getByRole("figure", { name: "src/auth/session/refresh.test.ts" });
    expect(fig.querySelector("[data-part='dir']")).toHaveTextContent("src/auth/session/");
    expect(fig.querySelector("[data-part='base']")).toHaveTextContent("refresh.test.ts");
  });
});
