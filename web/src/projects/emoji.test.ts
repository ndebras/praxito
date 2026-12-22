import { describe, expect, it } from "vitest";
import { COMMON_EMOJI, lastEmoji } from "./emoji";

describe("lastEmoji", () => {
  it("keeps one whole emoji, the last typed", () => {
    expect(lastEmoji("🏠")).toBe("🏠");
    expect(lastEmoji("🏠👨‍👩‍👧")).toBe("👨‍👩‍👧");
    expect(lastEmoji("🇧🇪")).toBe("🇧🇪");
    expect(lastEmoji("👍🏽 ok")).toBe("👍🏽");
    for (const emoji of COMMON_EMOJI) expect(lastEmoji(emoji)).toBe(emoji);
  });

  it("refuses plain text", () => {
    expect(lastEmoji("home 12 #")).toBeNull();
    expect(lastEmoji("")).toBeNull();
  });
});
