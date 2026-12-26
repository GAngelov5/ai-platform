import assert from "node:assert/strict";
import { test } from "node:test";
import { readNumber } from "../app/bootcamp/inputs/typedNumber.ts";

const valueOf = (raw: string) => readNumber(raw).value;

void test("a thousands separator doesn't make a number a thousand times smaller", () => {
  for (const raw of ["1200", "1,200", "1 200", "1.200", "1'200", "1\u00A0200", "1\u202F200", " 1,200 "]) assert.equal(valueOf(raw), 1200, raw);
  for (const raw of ["1,234,567", "1 234 567", "1.234.567"]) assert.equal(valueOf(raw), 1_234_567, raw);
  for (const raw of ["1,200.5", "1.200,5", "1 200,5", "1 200.50"]) assert.equal(valueOf(raw), 1200.5, raw);
});

void test("a decimal comma and a decimal point both work, also while still typing", () => {
  for (const raw of ["2,5", "2.5", "2,50"]) assert.equal(valueOf(raw), 2.5, raw);
  assert.equal(valueOf("0,125"), 0.125);
  assert.equal(valueOf(",5"), 0.5);
  assert.equal(valueOf("2,"), 2);
  assert.equal(valueOf("0"), 0);
});

void test("what isn't a number is said to be invalid; an empty field isn't", () => {
  for (const raw of ["abc", "-5", "1e3", "12 5", "1,2,3", "1,200,5", ",", "5 min", "Infinity"]) assert.deepEqual(readNumber(raw), { value: null, invalid: true, unclear: false }, raw);
  for (const raw of ["", "  "]) assert.deepEqual(readNumber(raw), { value: null, invalid: false, unclear: false });
});

void test("what can be read in two ways is marked, so that the page can say how it was read", () => {
  for (const raw of ["1,200", "1.200", "1 200", "0,125", "1,2000"]) assert.equal(readNumber(raw).unclear, true, raw);
  for (const raw of ["1200", "2,5", "2.50", "7"]) assert.equal(readNumber(raw).unclear, false, raw);
});
