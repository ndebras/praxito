import { expect, it } from "vitest";
import { repeatChoices, repeatPhrases } from "./repeat";

it("completes short answers in both languages", () => {
  const second = (text: string) => repeatPhrases(text)[1];
  expect(second("3 days")).toBe("every 3 days");
  expect(second("monday, thursday")).toBe("every monday, thursday");
  expect(second("3 jours")).toBe("tous les 3 jours");
  expect(second("2 semaines")).toBe("toutes les 2 semaines");
  expect(second("lundi")).toBe("chaque lundi");
  expect(second("lundis")).toBe("tous les lundis");
  expect(second("le 1er du mois")).toBe("tous les 1er du mois");
  expect(repeatPhrases("daily")).toEqual(["every day"]);
  // What is complete already comes first.
  expect(repeatPhrases("every monday")[0]).toBe("every monday");
});

it("offers choices around the date of the task", () => {
  expect(repeatChoices("2026-12-22")).toEqual(["every day", "every weekday", "every tuesday", "every 2 weeks", "every month on the 22nd", "every last day of the month", "every year on December 22"]);
  expect(repeatChoices("2026-12-22", "3")).toEqual(["every 3 days", "every 3 weeks", "every 3 months", "every 3 years"]);
});
