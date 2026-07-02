const FULL_WIDTH_COLON = "：";
const PLAN_START_LABEL = "计划开始";

export function splitLabel(label) {
  const fullWidthIndex = label.indexOf(FULL_WIDTH_COLON);
  const asciiIndex = label.indexOf(":");
  const index = fullWidthIndex >= 0 ? fullWidthIndex : asciiIndex;

  if (index < 0) {
    return { key: label.trim(), value: "是", kind: "boolean" };
  }

  return {
    key: label.slice(0, index).trim(),
    value: label.slice(index + 1).trim(),
    kind: "scoped"
  };
}

export function labelValue(labels, key) {
  const match = labels.map(splitLabel).find((item) => item.key === key);
  return match?.value || "";
}

export function scopedLabelValues(labels, key) {
  return [...new Set(
    labels
      .map((label) => splitLabel(typeof label === "string" ? label : label.name || ""))
      .filter((item) => item.kind === "scoped" && item.key === key && item.value)
      .map((item) => item.value)
  )].sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
}

function validLabelColor(color) {
  return typeof color === "string" && (/^#[0-9a-f]{3,8}$/i.test(color) || /^[a-z]+$/i.test(color));
}

export function scopedLabelColorMap(labels, key) {
  const map = new Map();

  labels.forEach((label) => {
    if (!label || typeof label === "string") return;
    const parsed = splitLabel(label.name || "");
    if (parsed.kind !== "scoped" || parsed.key !== key || !parsed.value) return;

    map.set(parsed.value, {
      color: validLabelColor(label.color) ? label.color : "",
      textColor: validLabelColor(label.text_color) ? label.text_color : ""
    });
  });

  return map;
}

export function buildLabelColumns(issues, fixedColumns) {
  const columns = new Map();
  issues.forEach((issue) => {
    issue.labels.forEach((label) => {
      const parsed = splitLabel(label);
      if (parsed.key === PLAN_START_LABEL) return;
      if (fixedColumns.includes(parsed.key)) return;
      if (!columns.has(parsed.key)) {
        columns.set(parsed.key, parsed.kind);
      }
    });
  });

  return [...columns.entries()].map(([key, kind]) => ({ key, kind }));
}

export function issueLabelMap(labels) {
  const map = new Map();

  labels.forEach((label) => {
    const parsed = splitLabel(label);
    if (!map.has(parsed.key)) map.set(parsed.key, []);
    map.get(parsed.key).push(parsed.value);
  });

  return map;
}

export function setScopedLabel(labels, key, value) {
  const prefixA = `${key}${FULL_WIDTH_COLON}`;
  const prefixB = `${key}:`;
  const next = labels.filter((label) => !label.startsWith(prefixA) && !label.startsWith(prefixB));
  if (value) next.push(`${key}${FULL_WIDTH_COLON}${value}`);
  return next;
}

export function getPlanStartLabel(labels) {
  return labelValue(labels, PLAN_START_LABEL);
}

export function setPlanStartLabel(labels, value) {
  return setScopedLabel(labels, PLAN_START_LABEL, value);
}
