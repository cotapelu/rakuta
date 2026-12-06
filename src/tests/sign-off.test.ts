import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseSignOffChecklist,
  readSignOffReport,
  REQUIRED_APPROVERS,
} from "../tools/release/sign-off-check.js";

const root = fileURLToPath(new URL("../..", import.meta.url));

describe("sign-off checklist", () => {
  it("detects a missing checklist", () => {
    const report = readSignOffReport(join(root, "docs", "does-not-exist.md"));

    expect(report.exists).toBe(false);
    expect(report.missingSections).toEqual(REQUIRED_APPROVERS);
  });

  it("detects missing approval sections", () => {
    const { missingSections } = parseSignOffChecklist("## Release\n\n- [ ] one item\n");

    expect(missingSections).toEqual(REQUIRED_APPROVERS);
  });

  it("counts checked and pending checkboxes per section", () => {
    const { sections } = parseSignOffChecklist(
      "## Tech Lead\n\n- [x] approved item\n- [ ] pending item\n\n## QA\n\n- [x] done\n",
    );

    const techLead = sections.find((section) => section.title === "Tech Lead");
    expect(techLead?.checked).toBe(1);
    expect(techLead?.pending).toBe(1);
  });
});
