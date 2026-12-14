/**
 * S04 chat cards: pure (ARCHITECTURE §6.3, no fetching inside a card). The thread hands an
 * attachment its picture; an image still on its way keeps its box so nothing jumps.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AttachmentCard } from "./AttachmentCard";
import { DiffCard } from "./DiffCard";
import { FileOfferCard } from "./FileOfferCard";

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
