// @vitest-environment node
import { expect, it } from "vitest";
import { csvCell } from "@/lib/csv";

it("exports untrusted inventory labels as literal spreadsheet text", () => {
  for (const text of ["=SUM(1+1)", "+1", "-1", "@SUM(A1)", " \t=SUM(1+1)", "\r\n=1"]) {
    expect(csvCell(text)).toBe('"\'' + text + '"');
  }
  expect(csvCell('Produto; "Especial"\nQA')).toBe('"Produto; ""Especial""\nQA"');
  expect(csvCell(-5)).toBe('"-5"');
  expect(csvCell(null)).toBe('""');
});
