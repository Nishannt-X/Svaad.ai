import { expect, test } from "bun:test";
import { genderFromOwnWords as g } from "../src/brain/capture";
test("gender comes only from the cook's own first-person verb forms", () => {
  expect(g("आज मैं आपको Maggi बनाना सिखाऊंगा।")).toBe("male");
  expect(g("आज मैं आपको मैगी बनाना सिखाऊँगी")).toBe("female");
  expect(g("मैं रोज़ यही बनाता हूँ")).toBe("male");
  expect(g("मैं प्याज़ काट रही हूं")).toBe("female");
  expect(g("मेरी दादी ऐसे बनाती थी")).toBeNull();
  expect(g("वो बनाती है")).toBeNull();
  expect(g("पहले दो कप पानी उबालते हैं")).toBeNull();
  expect(g("Maggi bana rahe hain")).toBeNull();
});
