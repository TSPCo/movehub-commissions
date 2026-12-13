import { test } from "node:test";
import assert from "node:assert/strict";
import { makeFeeEarnerResolver } from "./feeEarnerMatch";

const users = [
  { id: "sam", email: "teambond@move-hub.co.uk", intouchFeeEarnerName: "Sam Rodgers" },
  { id: "deb", email: "teamwaterloo@move-hub.co.uk", intouchFeeEarnerName: "Debra Murray" },
  { id: "admin", email: "admin@move-hub.co.uk", intouchFeeEarnerName: null },
];
const resolve = makeFeeEarnerResolver(users);

test("either surname matches by the unchanged email", () => {
  assert.equal(resolve("Sam Rodgers", "teambond@move-hub.co.uk"), "sam");
  assert.equal(resolve("Sam Crawford", "TeamBond@Move-Hub.co.uk "), "sam");
});

test("falls back to the fee-earner name when there is no email or no email match", () => {
  assert.equal(resolve("Sam Rodgers", null), "sam");
  assert.equal(resolve(" debra murray ", "someone@else.com"), "deb");
});

test("email wins over a name that belongs to someone else", () => {
  assert.equal(resolve("Debra Murray", "teambond@move-hub.co.uk"), "sam");
});

test("unknown name and email stay unattributed", () => {
  assert.equal(resolve("Sam Crawford", null), null);
  assert.equal(resolve(null, null), null);
});

test("staff without a fee-earner name are never matched by email", () => {
  assert.equal(resolve("Anyone", "admin@move-hub.co.uk"), null);
});
