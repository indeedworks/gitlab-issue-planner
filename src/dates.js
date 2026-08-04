import dayjs from "dayjs";
import { holiday } from "@kang8/chinese-holidays";

function asChinaDate(date) {
  return dayjs(date).format("YYYY-MM-DD");
}

function toHolidayDate(date) {
  return new Date(`${asChinaDate(date)}T00:00:00+08:00`);
}

export function isWorkday(date) {
  return holiday.isWorkday(toHolidayDate(date));
}

export function estimateWorkDays(estimateSeconds) {
  if (!estimateSeconds) return 0;
  return Math.max(1, Math.ceil(estimateSeconds / 3600 / 8));
}

export function nearestWorkday(date, direction = "forward") {
  if (!date) return "";

  let cursor = dayjs(date);
  const step = direction === "backward" ? -1 : 1;
  let guard = 0;

  while (!isWorkday(cursor) && guard < 370) {
    cursor = cursor.add(step, "day");
    guard += 1;
  }

  return cursor.format("YYYY-MM-DD");
}

export function addWorkdays(startDate, workdays) {
  if (!startDate || !workdays) return "";

  let cursor = dayjs(nearestWorkday(startDate, "forward"));
  let remaining = Math.max(1, workdays) - 1;
  let guard = 0;

  while (remaining > 0 && guard < 3700) {
    cursor = cursor.add(1, "day");
    if (isWorkday(cursor)) remaining -= 1;
    guard += 1;
  }

  return cursor.format("YYYY-MM-DD");
}

export function subtractWorkdays(endDate, workdays) {
  if (!endDate || !workdays) return "";

  let cursor = dayjs(nearestWorkday(endDate, "backward"));
  let remaining = Math.max(1, workdays) - 1;
  let guard = 0;

  while (remaining > 0 && guard < 3700) {
    cursor = cursor.subtract(1, "day");
    if (isWorkday(cursor)) remaining -= 1;
    guard += 1;
  }

  return cursor.format("YYYY-MM-DD");
}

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
  return subtractWorkdays(dueDate, estimateWorkDays(estimateSeconds));
}

export function inferDueDate(planStartDate, estimateSeconds) {
  return addWorkdays(planStartDate, estimateWorkDays(estimateSeconds));
}
