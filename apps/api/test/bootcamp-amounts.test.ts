import { withAnswer, type BootcampAnswers } from "@platform/contracts";
import { describe, expect, it } from "vitest";
import { hasInventedAmount, knownAmounts, longestDays, withoutInventedAmounts } from "../src/bootcamp-amounts.js";

const nothing = knownAmounts({});
const said = (text: string) => knownAmounts(withAnswer({}, "q1", "answered", { text }));

describe("amounts nobody mentioned", () => {
  it.each([
    "This saves 12 hours a month.",
    "It costs 1,200 euros.",
    "It costs €5k a year.",
    "That is $ 300 lost.",
    "Errors fall by 30%.",
    "Errors fall by 30 percent.",
    "Every order takes twenty minutes longer.",
    "Every order takes twenty-five minutes longer.",
    "A 2-hour meeting is wasted.",
    "They lose half an hour on it.",
    "They lose an hour and a half on it.",
    "Hundreds of hours are lost.",
    "The time could be halved.",
    "Between 2 and 3 hours are lost.",
    "Губят се 12 часа месечно.",
    "Губят се дванадесет часа месечно.",
    "Губят се двадесет и пет минути.",
    "Губи се половин час на поръчка.",
    "Струва 1 200 лв. на месец.",
    "Струва 5 хил. евро.",
    "Струва 300 лева.",
    "Грешките намаляват с 30 процента.",
    "Грешките намаляват с тридесет на сто.",
    "Губят се стотици часове.",
    "Времето ще намалее наполовина.",
  ])("are found in: %s", (text) => {
    expect(hasInventedAmount(text, nothing)).toBe(true);
  });

  it.each([
    "Three teams type the same order.",
    "The office reads email at 16:00 ч. every day.",
    "Try it for 7 days with 2 teams.",
    "The order has five parts.",
    "Поръчката има пет части.",
    "Често чака 3 дни.",
    "Орders wait for hours.",
    "12 wrong deliveries a week.",
    "Двойно въвеждане на поръчките.",
  ])("are not seen in: %s", (text) => {
    expect(hasInventedAmount(text, nothing)).toBe(false);
  });
});

describe("amounts from the answers", () => {
  it("are recognised however they are written", () => {
    const known = said("We lose 90 minutes and 1200 euros, about 20% of the time.");
    for (const text of ["1.5 hours", "an hour and a half", "€1,200", "1 200 евро", "€1.2k", "двадесет на сто"]) expect(hasInventedAmount(`It is ${text}.`, known), text).toBe(false);
  });

  it("of one kind don't allow the same number of another kind", () => {
    const known = said("It takes 20 minutes.");
    expect(hasInventedAmount("It takes 20 hours.", known)).toBe(true);
    expect(hasInventedAmount("It costs 20 euros.", known)).toBe(true);
  });

  it("include the figures of the problems, the weekly hours and the numbers of the goal", () => {
    let answers: BootcampAnswers = withAnswer({}, "q21", "answered", { figures: [{ problemId: "p", times: 3, per: "week", minutes: 45, people: 2 }] });
    answers = withAnswer(answers, "q26", "answered", { text: "Maria", hours: 5 });
    answers = withAnswer(answers, "q5", "answered", { measure: "Late deliveries", now: "12", target: "3" });
    const known = knownAmounts(answers);
    expect(hasInventedAmount("45 minutes, 5 hours, from 12% to 3%.", known)).toBe(false);
    expect(hasInventedAmount("2 hours.", known)).toBe(true);
  });
});

describe("removing them", () => {
  it("takes out only the sentence with the amount", () => {
    expect(withoutInventedAmounts("Type each order once. This saves 12 hours a month. The office checks it.", nothing)).toBe("Type each order once. The office checks it.");
    expect(withoutInventedAmounts("Въвеждайте веднъж. Спестява 500 лв. на месец. Офисът проверява.", nothing)).toBe("Въвеждайте веднъж. Офисът проверява.");
  });
});

describe("the length of a test", () => {
  it("is the longest one named, in days", () => {
    expect(longestDays("Try it for 3 weeks, then 2 days more.")).toBe(21);
    expect(longestDays("Опитайте 10 дни.")).toBe(10);
    expect(longestDays("Опитайте два месеца.")).toBe(60);
    expect(longestDays("Try it with one team.")).toBe(0);
  });
});
