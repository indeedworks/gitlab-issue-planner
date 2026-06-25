import dayjs from "dayjs";

export function secondsToHours(seconds) {
  if (!seconds) return "";
  return Math.round((seconds / 3600) * 10) / 10;
}

export function hoursToGitLabDuration(hours) {
  const numeric = Number(hours);
  if (!Number.isFinite(numeric) || numeric <= 0) return "0h";
  return `${numeric}h`;
}

export function inferPlanStart(dueDate, estimateSeconds) {
  if (!dueDate || !estimateSeconds) return "";

  const days = Math.max(1, Math.ceil(estimateSeconds / 3600 / 8));
  return dayjs(dueDate).subtract(days - 1, "day").format("YYYY-MM-DD");
}
