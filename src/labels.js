const FULL_WIDTH_COLON = "：";
const PLAN_START_LABEL = "计划开始";
const NAMED_PRIORITY_RANKS = new Map([
  ["最高", 0],
  ["紧急", 0],
  ["critical", 0],
  ["urgent", 0],
  ["高", 1],
  ["high", 1],
  ["中", 2],
  ["普通", 2],
  ["medium", 2],
  ["normal", 2],
  ["低", 3],
  ["low", 3],
  ["最低", 4]
]);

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

export function setBooleanLabel(labels, label, enabled) {
  const next = labels.filter((item) => item !== label);
  if (enabled) next.push(label);
  return next;
}

export function comparePriorityValues(a, b) {
  const priorityRank = (value) => {
    const normalized = String(value || "").trim().toLowerCase();
    if (!normalized) return { group: 3, rank: 0, value: "" };

    const numbered = normalized.match(/^p(?:riority)?[\s_:：-]*(\d+)$/i);
    if (numbered) return { group: 0, rank: Number(numbered[1]), value: normalized };

    if (NAMED_PRIORITY_RANKS.has(normalized)) {
      return { group: 1, rank: NAMED_PRIORITY_RANKS.get(normalized), value: normalized };
    }

    return { group: 2, rank: 0, value: normalized };
  };

  const aRank = priorityRank(a);
  const bRank = priorityRank(b);
  return aRank.group - bRank.group
    || aRank.rank - bRank.rank
    || aRank.value.localeCompare(bRank.value, "zh-Hans-CN");
}

export function getPlanStartLabel(labels) {
  return labelValue(labels, PLAN_START_LABEL);
}

export function setPlanStartLabel(labels, value) {
  return setScopedLabel(labels, PLAN_START_LABEL, value);
}
