import dayjs from "dayjs";

export function secondsToDuration(seconds) {
  if (!seconds) return "";

  const hours = seconds / 3600;
  if (hours % 160 === 0) return `${hours / 160}mo`;
  if (hours % 40 === 0) return `${hours / 40}w`;
  if (hours % 8 === 0) return `${hours / 8}d`;
  if (Number.isInteger(hours)) return `${hours}h`;
  return `${Math.round(hours * 10) / 10}h`;
}

export function normalizeGitLabDuration(duration) {
  const value = String(duration || "").trim().toLowerCase();
  if (!value) return "0h";
  if (/^\d+(\.\d+)?\s*(mo|w|d|h|m)$/.test(value)) return value.replace(/\s+/g, "");
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric >= 0) return `${numeric}h`;
  throw new Error("预估工时格式应为 8h、2d、4w，或纯数字小时数");
}

export function inferPlanStart(dueDate, estimateSeconds) {
  if (!dueDate || !estimateSeconds) return "";

  const days = Math.max(1, Math.ceil(estimateSeconds / 3600 / 8));
  return dayjs(dueDate).subtract(days - 1, "day").format("YYYY-MM-DD");
}
