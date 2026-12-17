import { describe, expect, test } from "bun:test";
import { plateKey } from "../lib/art";

describe("book illustration", () => {
  test("the dish name decides first", () => {
    expect(plateKey({ en: "Boiling water", hi: "उबला पानी" }, "other")).toBe("water");
    expect(plateKey({ en: "Masala chai" }, "drink")).toBe("chai");
    expect(plateKey({ en: "Dal makhani" }, "curry")).toBe("dal");
    expect(plateKey({ hi: "राजमा चावल" }, null)).toBe("rajma");
    expect(plateKey({ en: "Aloo paratha" }, "bread")).toBe("paratha");
  });
  test("then the category, then a plain thali, never a curry by default", () => {
    expect(plateKey({ en: "Grandma's special" }, "drink")).toBe("drink");
    expect(plateKey({ en: "Something new" }, null)).toBe("plain");
    expect(plateKey({ en: "Something new" }, "other")).toBe("plain");
  });
  test("a one-ingredient dish with an unknown name is pictured as that ingredient", () => {
    expect(plateKey({ en: "Garam" }, null, ["Water"])).toBe("water");
  });
});
