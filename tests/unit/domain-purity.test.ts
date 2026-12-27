import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const DOMAIN_DIR = path.resolve(__dirname, "../../src/domain");

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
}

describe("domain layer purity & zero floating-point guard", () => {
  const files = fs
    .readdirSync(DOMAIN_DIR)
    .filter((file) => file.endsWith(".ts"));

  it("contains all expected pure domain modules", () => {
    expect(files).toEqual(
      expect.arrayContaining([
        "constants.ts",
        "money.ts",
        "split-calculator.ts",
        "debt-simplifier.ts",
        "date.ts",
        "index.ts",
      ])
    );
  });

  it("has zero imports from react, next, or supabase", () => {
    const forbiddenImport =
      /from\s+["'](react|react-dom|next(\/.*)?|@supabase\/.*)["']/;
    for (const file of files) {
      const content = fs.readFileSync(path.join(DOMAIN_DIR, file), "utf8");
      expect(content, `${file} must not import framework/DB packages`).not.toMatch(
        forbiddenImport
      );
    }
  });

  it("has zero floating-point arithmetic helpers in money/ledger modules", () => {
    const forbiddenFloatCalls = /\b(parseFloat|Math\.floor|Math\.round|Math\.ceil|toFixed)\b/;
    for (const file of files) {
      const content = stripComments(
        fs.readFileSync(path.join(DOMAIN_DIR, file), "utf8")
      );
      expect(
        content,
        `${file} must not use floating-point rounding/parsing helpers`
      ).not.toMatch(forbiddenFloatCalls);
    }
  });
});
