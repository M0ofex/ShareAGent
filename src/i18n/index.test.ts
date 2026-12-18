import { describe, expect, it } from "vitest";
import { locale, setLocale, t } from "./index";

describe("i18n", () => {
  it("switches between en and ar and interpolates variables", () => {
    setLocale("en");
    expect(locale()).toBe("en");
    expect(t("topbar.dirty", { count: 3 })).toBe("3 dirty");

    setLocale("ar");
    expect(locale()).toBe("ar");
    expect(t("topbar.dirty", { count: 3 })).toBe("3 معدّل");
    expect(t("composer.send")).toBe("إرسال");
  });
});
