import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RegistrationForm } from "@/app/households/registration-form";

// UI side of AH-10: the form can't be saved without consent. The server
// rejects it too (see households.test.ts); this checks what the volunteer sees.

afterEach(cleanup);

const consent = { version: "v1", en: ["We will keep your family's names."], ar: ["سنحتفظ بأسماء أفراد عائلتك."] };

function setup() {
  const action = vi.fn(async () => undefined);
  render(<RegistrationForm action={action} areas={["Mina", "Tripoli"]} consent={consent} />);
  return { action };
}

function fillStepOne() {
  fireEvent.change(screen.getByLabelText(/Head of household name/), { target: { value: "Mhmd Haddad" } });
  fireEvent.change(screen.getByLabelText("Sex"), { target: { value: "MALE" } });
  fireEvent.change(screen.getByLabelText("Age band"), { target: { value: "AGE_40_59" } });
  fireEvent.change(screen.getByLabelText("Area"), { target: { value: "Mina" } });
}

function goToConsent() {
  fillStepOne();
  fireEvent.click(screen.getByRole("button", { name: /Next: family members/ }));
  fireEvent.click(screen.getByRole("button", { name: /Next: consent/ }));
}

describe("RegistrationForm", () => {
  it("starts on step 1 and won't move on with required fields empty", () => {
    setup();
    expect(screen.getByText(/Step 1 of 3/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Next: family members/ }));
    expect(screen.getByText(/Step 1 of 3/)).toBeTruthy();
  });

  it("goes through the three steps", () => {
    setup();
    goToConsent();
    expect(screen.getByText(/Step 3 of 3/)).toBeTruthy();
    expect(screen.getByText(/We will keep your family's names/)).toBeTruthy();
  });

  it("keeps Save disabled until the consent box is ticked", () => {
    setup();
    goToConsent();
    const save = screen.getByRole("button", { name: "Save household" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/they agreed/));
    expect(save.disabled).toBe(false);
  });

  it("doesn't submit without consent", async () => {
    const { action } = setup();
    goToConsent();
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Save household" }).closest("form")!);
    });
    expect(action).not.toHaveBeenCalled();
  });

  it("submits the consent and its text version once ticked", async () => {
    const { action } = setup();
    goToConsent();
    fireEvent.click(screen.getByLabelText(/they agreed/));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save household" }));
    });
    expect(action).toHaveBeenCalledTimes(1);
    const data = (action.mock.calls[0] as unknown[])[1] as FormData;
    expect(data.get("consent")).toBe("yes");
    expect(data.get("consentVersion")).toBe("v1");
    expect(data.get("headName")).toBe("Mhmd Haddad");
  });

  it("shows the consent text in Arabic", () => {
    setup();
    goToConsent();
    fireEvent.click(screen.getByRole("button", { name: "العربية" }));
    expect(screen.getByText(/سنحتفظ/)).toBeTruthy();
  });

  it("allows at most 3 vulnerability flags", () => {
    setup();
    fillStepOne();
    fireEvent.click(screen.getByRole("button", { name: /Next: family members/ }));
    for (const f of ["Large family", "Displaced", "Elderly"]) fireEvent.click(screen.getByLabelText(f));
    expect((screen.getByLabelText("Disability") as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Elderly"));
    expect((screen.getByLabelText("Disability") as HTMLInputElement).disabled).toBe(false);
  });

  it("counts the household size from the members", () => {
    setup();
    fillStepOne();
    fireEvent.click(screen.getByRole("button", { name: /Next: family members/ }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add member" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add member" }));
    expect(screen.getByText("3")).toBeTruthy();
  });

  describe("possible duplicate warning (AH-13)", () => {
    const warning = { duplicates: [{ headName: "Huda Jaber", area: "Mina", registeredAt: new Date("2026-10-03"), reasons: ["Same phone", "Same area"] }] };

    async function saveWithWarning() {
      const action = vi.fn(async (_prev: unknown, data: FormData) => (data.get("duplicateChecked") === "yes" ? undefined : warning));
      render(<RegistrationForm action={action} areas={[]} consent={consent} />);
      goToConsent();
      fireEvent.click(screen.getByLabelText(/they agreed/));
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Save household" }));
      });
      return action;
    }

    it("shows the other family's name, area and why, but can still save", async () => {
      await saveWithWarning();
      expect(screen.getByText("Possible duplicate")).toBeTruthy();
      expect(screen.getByText("Huda Jaber")).toBeTruthy();
      expect(screen.getByText("Same phone")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Save anyway, send for review" })).toBeTruthy();
    });

    it("Save anyway sends the same form again, marked as checked", async () => {
      const action = await saveWithWarning();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Save anyway, send for review" }));
      });
      expect(action).toHaveBeenCalledTimes(2);
      const second = (action.mock.calls[1] as unknown[])[1] as FormData;
      expect(second.get("duplicateChecked")).toBe("yes");
      expect(second.get("headName")).toBe("Mhmd Haddad");
      expect(second.get("consent")).toBe("yes");
    });

    it("Go back returns to step 1 with everything still filled in", async () => {
      await saveWithWarning();
      fireEvent.click(screen.getByRole("button", { name: "Go back and check" }));
      expect(screen.queryByText("Possible duplicate")).toBeNull();
      expect(screen.getByText(/Step 1 of 3/)).toBeTruthy();
      expect((screen.getByLabelText(/Head of household name/) as HTMLInputElement).value).toBe("Mhmd Haddad");
    });
  });
});
