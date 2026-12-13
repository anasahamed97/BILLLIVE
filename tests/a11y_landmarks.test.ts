import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const PUBLIC_PAGES = [
  "src/app/page.tsx",
  "src/app/login/page.tsx",
  "src/app/verify/page.tsx",
];

for (const relPath of PUBLIC_PAGES) {
  const source = fs.readFileSync(path.join(process.cwd(), relPath), "utf8");

  test(`${relPath} has a <main> landmark`, () => {
    assert.match(source, /<main[\s>]/);
    assert.match(source, /<\/main>/);
  });

  test(`${relPath} has a level-one heading (<h1>)`, () => {
    assert.match(source, /<h1[\s>]/);
  });

  test(`${relPath} does not skip heading levels`, () => {
    const levels: number[] = [];
    const headingRe = /<(h[1-6]|CardTitle)[\s>]/g;
    let m: RegExpExecArray | null;
    while ((m = headingRe.exec(source)) !== null) {
      levels.push(m[1] === "CardTitle" ? 3 : Number(m[1].slice(1)));
    }
    assert.ok(levels.length > 0, "Expected at least one heading");
    assert.equal(levels[0], 1, "First heading must be h1");
    for (let i = 1; i < levels.length; i++) {
      assert.ok(
        levels[i] <= levels[i - 1] + 1,
        `Heading level jumped from h${levels[i - 1]} to h${levels[i]}`
      );
    }
  });
}
