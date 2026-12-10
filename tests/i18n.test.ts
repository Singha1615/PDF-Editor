import { describe, expect, it } from "vitest";
import { en, type MessageKey } from "@/lib/i18n/en";
import { th } from "@/lib/i18n/th";
import { km } from "@/lib/i18n/km";
import { format, t, tn, translate, useLang } from "@/lib/i18n";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const keys = Object.keys(en) as MessageKey[];

describe("translations", () => {
  for (const [name, dict] of [
    ["th", th],
    ["km", km],
  ] as const) {
    it(`${name} has every key, non-empty`, () => {
      expect(Object.keys(dict).sort()).toEqual([...keys].sort());
      for (const k of keys) expect(dict[k].trim(), k).not.toBe("");
    });

    it(`${name} uses the same placeholders as English`, () => {
      for (const k of keys) expect(placeholders(dict[k]), k).toEqual(placeholders(en[k]));
    });
  }

  it("Thai and Khmer strings are written in their own scripts", () => {
    expect(th["common.cancel"]).toMatch(/[฀-๿]/);
    expect(km["common.cancel"]).toMatch(/[ក-៿]/);
  });

  it("formats values and switches language", () => {
    expect(format("Page {n} of {total}", { n: 2, total: 5 })).toBe("Page 2 of 5");
    expect(translate("th", "editor.pageOf", { n: 1, total: 3 })).toBe("หน้า 1 จาก 3");
    useLang.setState({ lang: "km" });
    expect(t("common.pages", { n: 4 })).toBe("4 ទំព័រ");
    useLang.setState({ lang: "en" });
    expect(tn("common.pages", 1)).toBe("1 page");
    expect(tn("common.pages", 3)).toBe("3 pages");
  });
});
