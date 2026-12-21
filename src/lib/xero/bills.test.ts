import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBillsCsv, parseIsoDay, withUniqueNumbers, type Bill } from "./bills";

const bill: Bill = { contactName: "Jane Smith", number: "SB-JS-0001", date: "2026-11-03", dueDate: "2026-11-20", description: "Commission", netPence: 10000, vatPence: 0 };
const cells = (csv: string) => csv.trimEnd().split("\r\n").map((r) => r.split(","));

test("one row per bill, UK dates, net amount, no VAT", () => {
  const [head, row] = cells(buildBillsCsv([bill]));
  const get = (h: string) => row[head.indexOf(h)];
  assert.equal(row.length, head.length);
  assert.equal(get("*InvoiceDate"), "03/11/2026");
  assert.equal(get("*DueDate"), "20/11/2026");
  assert.equal(get("*UnitAmount"), "100.00");
  assert.equal(get("*AccountCode"), "325");
  assert.equal(get("*TaxType"), "No VAT");
  assert.equal(get("TaxAmount"), "");
});

test("VAT: 20% is left to Xero, anything else is stated", () => {
  const [head, usual, odd] = cells(buildBillsCsv([{ ...bill, vatPence: 2000 }, { ...bill, number: "2", vatPence: 1999 }]));
  const i = head.indexOf("TaxAmount");
  assert.equal(usual[head.indexOf("*TaxType")], "20% (VAT on Expenses)");
  assert.equal(usual[i], "");
  assert.equal(odd[i], "19.99");
});

test("credit notes are negative", () => {
  const [head, row] = cells(buildBillsCsv([{ ...bill, netPence: -5000, vatPence: -1000 }]));
  assert.equal(row[head.indexOf("*UnitAmount")], "-50.00");
  assert.equal(row[head.indexOf("*TaxType")], "20% (VAT on Expenses)");
  assert.equal(row[head.indexOf("TaxAmount")], "");
});

test("numbers shared between people, or repeated by one person, never merge", () => {
  const out = withUniqueNumbers([bill, { ...bill, contactName: "John Shaw" }, { ...bill, number: "sb-js-0001 " }, { ...bill, number: "7" }]);
  assert.deepEqual(out.map((b) => b.number), ["SB-JS-0001 Jane Smith", "SB-JS-0001 John Shaw", "sb-js-0001 Jane Smith (2)", "7"]);
});

test("a made-up number never clashes with a real one", () => {
  const out = withUniqueNumbers([{ ...bill, number: "1" }, { ...bill, number: "1", contactName: "John Shaw" }, { ...bill, number: "1 Jane Smith" }]);
  assert.equal(new Set(out.map((b) => b.number.toLowerCase())).size, 3);
  assert.equal(out[2].number, "1 Jane Smith");
});

test("commas and quotes are escaped", () => {
  assert.match(buildBillsCsv([{ ...bill, contactName: 'Smith, "J"' }]), /"Smith, ""J"""/);
});

test("parseIsoDay rejects dates that don't exist", () => {
  assert.equal(parseIsoDay("2026-02-30"), null);
  assert.equal(parseIsoDay("2026-06-01")?.toISOString(), "2026-06-01T00:00:00.000Z");
});
