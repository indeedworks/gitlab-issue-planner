import assert from "node:assert/strict";
import test from "node:test";
import { comparePriorityValues, labelValue, scopedLabelValues, setBooleanLabel, setScopedLabel } from "../src/labels.js";

test("setScopedLabel replaces priority while preserving unrelated labels", () => {
  const labels = ["项目：门户", "优先级：低", "问题状态：处理中"];
  const updated = setScopedLabel(labels, "优先级", "高");

  assert.deepEqual(updated, ["项目：门户", "问题状态：处理中", "优先级：高"]);
  assert.equal(labelValue(updated, "优先级"), "高");
});

test("setScopedLabel removes full-width and ASCII scoped priority labels when cleared", () => {
  const labels = ["优先级：高", "优先级:低", "后端"];

  assert.deepEqual(setScopedLabel(labels, "优先级", ""), ["后端"]);
});

test("setBooleanLabel adds and removes an unscoped label", () => {
  assert.deepEqual(setBooleanLabel(["后端"], "需评审", true), ["后端", "需评审"]);
  assert.deepEqual(setBooleanLabel(["后端", "需评审"], "需评审", false), ["后端"]);
});

test("setBooleanLabel does not duplicate an enabled label", () => {
  assert.deepEqual(setBooleanLabel(["后端", "需评审"], "需评审", true), ["后端", "需评审"]);
});

test("scopedLabelValues returns project priority options without duplicates", () => {
  const projectLabels = [
    { name: "优先级：高" },
    { name: "优先级:低" },
    { name: "优先级：高" },
    { name: "问题状态：处理中" }
  ];

  assert.deepEqual(scopedLabelValues(projectLabels, "优先级"), ["低", "高"]);
});

test("comparePriorityValues sorts common and numbered priorities with empty values last", () => {
  assert.deepEqual(["低", "", "紧急", "中", "高"].sort(comparePriorityValues), ["紧急", "高", "中", "低", ""]);
  assert.deepEqual(["P2", "", "P0", "P1"].sort(comparePriorityValues), ["P0", "P1", "P2", ""]);
});
