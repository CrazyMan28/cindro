/**
 * S06 cards are pure (DESIGN §5 CardRegistry): props in, handlers in. Plain words in Simple (no
 * ids, no JSON); the technical detail only in Detailed; scopes only the card offers.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Approval, Question } from "../store/ingest";
import { ApprovalCard } from "./ApprovalCard";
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

describe("ApprovalCard", () => {
  it("says it in plain words in Simple: who, what, why, the risk and what approving does; no ids or JSON", () => {
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={idle} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    const card = screen.getByRole("article", { name: "Cindro wants to" });
    expect(card).toHaveTextContent("Let Cindro work on its own");
    expect(card).toHaveTextContent("Cindro will start this work on its own");
    expect(card).toHaveTextContent("High risk");
    expect(card).toHaveTextContent("If you approve");
    expect(card).toHaveTextContent("A safer way: Do a dry run and show me the result first");
    expect(card.textContent).not.toMatch(/ask-9ce1|ord_b8c3|proactive\.order|FAIL-CLOSED|\{|you wants to/);
  });

  it("shows the technical detail only in Detailed", () => {
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="detailed" flow={idle} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    const card = screen.getByRole("article", { name: "Cindro wants to" });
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
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledWith("task");
  });

  it("with one scope shows no picker and approves once", () => {
    const onApprove = vi.fn();
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={idle} phoneHasKeys={false} onApprove={onApprove} onDeny={noop} />);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledWith("once");
  });

  it("says the phone will ask for a fingerprint only when a phone can sign", () => {
    const { rerender } = render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={idle} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    expect(screen.queryByText("Your phone will ask for your fingerprint")).toBeNull();
    rerender(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={idle} phoneHasKeys onApprove={noop} onDeny={noop} />);
    expect(screen.getByText("Your phone will ask for your fingerprint")).toBeInTheDocument();
  });

  it("Deny… asks what to change, and the note is at most 8000 characters", () => {
    const onDeny = vi.fn();
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={idle} phoneHasKeys={false} onApprove={noop} onDeny={onDeny} />);
    fireEvent.click(screen.getByRole("button", { name: "Deny…" }));
    const note = screen.getByRole("textbox", { name: "Tell Cindro what to change" });
    fireEvent.change(note, { target: { value: "x".repeat(8001) } });
    expect(screen.getByRole("button", { name: "Deny" })).toBeDisabled();
    expect(screen.getByText("8001 / 8000")).toBeInTheDocument();
    fireEvent.change(note, { target: { value: "Not tonight" } });
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onDeny).toHaveBeenCalledWith("Not tonight");
  });

  it("while waiting for the phone, Approve becomes the Waiting for your phone pill", () => {
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={{ phase: "phone" }} phoneHasKeys onApprove={noop} onDeny={noop} />);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for your phone");
  });

  it("while a response is on its way, nothing can be pressed twice", () => {
    render(<ApprovalCard approval={approval()} botName="Cindro" detail="simple" flow={{ phase: "sending" }} phoneHasKeys={false} onApprove={noop} onDeny={noop} />);
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Deny…" })).toBeDisabled();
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
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    expect(onAnswer).toHaveBeenLastCalledWith("the Music folder");
  });

  it("can't send an empty answer or one over 2000 characters, nor twice while one is on its way", () => {
    const onAnswer = vi.fn();
    const { rerender } = render(<QuestionCard question={q} botName="Forge" busy={false} onAnswer={onAnswer} />);
    expect(screen.getByRole("button", { name: "Send answer" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer" }), { target: { value: "y".repeat(2001) } });
    expect(screen.getByRole("button", { name: "Send answer" })).toBeDisabled();
    rerender(<QuestionCard question={q} botName="Forge" busy onAnswer={onAnswer} />);
    expect(screen.getByRole("button", { name: "Desktop" })).toBeDisabled();
  });
});

describe("NoticeCard", () => {
  it("says the bot sent something this app can't show yet, with Copy details only in Detailed", () => {
    const { rerender } = render(<NoticeCard botName="Atlas" kind="hologram" payload={{ a: 1 }} detail="simple" />);
    expect(screen.getByText("Atlas sent something this app can't show yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Copy/ })).toBeNull();
    rerender(<NoticeCard botName="Atlas" kind="hologram" payload={{ a: 1 }} detail="detailed" />);
    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
  });
});
