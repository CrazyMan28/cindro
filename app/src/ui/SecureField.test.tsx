/** S06: the recovery PIN field keeps its value in the input only, and says what it is in plain sight. */
import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SecureField, type SecureFieldHandle } from "./SecureField";

describe("SecureField", () => {
  it("has a visible label that names it", () => {
    render(<SecureField ref={createRef<SecureFieldHandle>()} label="Recovery PIN" numeric />);
    expect(screen.getByText("Recovery PIN")).toBeVisible();
    expect(screen.getByLabelText("Recovery PIN")).toHaveAttribute("type", "password");
  });

  it("marks itself invalid when told, for a wrong PIN", () => {
    const { rerender } = render(<SecureField ref={createRef<SecureFieldHandle>()} label="Recovery PIN" />);
    expect(screen.getByLabelText("Recovery PIN")).not.toHaveAttribute("aria-invalid");
    rerender(<SecureField ref={createRef<SecureFieldHandle>()} label="Recovery PIN" invalid />);
    expect(screen.getByLabelText("Recovery PIN")).toHaveAttribute("aria-invalid", "true");
  });

  it("hands its value out once, then is empty, reporting only its shape", () => {
    const ref = createRef<SecureFieldHandle>();
    const onShape = vi.fn();
    render(<SecureField ref={ref} label="Recovery PIN" onShape={onShape} />);
    fireEvent.change(screen.getByLabelText("Recovery PIN"), { target: { value: "1234" } });
    expect(onShape).toHaveBeenLastCalledWith({ length: 4, digits: true });
    expect(ref.current?.take()).toBe("1234");
    expect(ref.current?.take()).toBe("");
  });
});
