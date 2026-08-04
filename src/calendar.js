import dayjs from "dayjs";
import { inferPlanStart, isWorkday, secondsToDuration } from "./dates.js";
import { issueLabelMap, labelValue } from "./labels.js";

export function issueFilterValues(issue, key) {
  if (key === "里程碑") return [issue.milestone?.title || "无里程碑"];
  if (key === "发现者") return issue.author?.name ? [issue.author.name] : [];
  if (key === "负责人") {
    const assignees = (issue.assignees || []).map((assignee) => assignee.name).filter(Boolean);
    return assignees.length ? assignees : ["未分配"];
  }

  const values = issueLabelMap(issue.labels || []).get(key) || [];
  return values.filter(Boolean);
}

export function headerFiltersFromQuery(query, currentUserName = "") {
  const filters = new Map();

  Object.entries(query).forEach(([key, value]) => {
    if (!key.startsWith("hf_")) return;
    const labelKey = key.slice(3);
    const rawValues = Array.isArray(value) ? value : [value];
    const selected = rawValues
      .flatMap((item) => String(item || "").split(","))
      .map((item) => item.trim())
      .filter(Boolean);

    const normalized = selected.map((item) => (
      labelKey === "发现者" && item === "我" && currentUserName ? currentUserName : item
    ));

    if (normalized.length) filters.set(labelKey, new Set(normalized));
  });

  return filters;
}

export function applyHeaderFilters(issues, filters) {
  if (!filters.size) return issues;

  return issues.filter((issue) => {
    for (const [key, selected] of filters.entries()) {
      const values = issueFilterValues(issue, key);
      if (!values.some((value) => selected.has(value))) return false;
    }
    return true;
  });
}

function issueCalendarItem(issue) {
  const dueDate = issue.due_date || "";
  const startDate = inferPlanStart(dueDate, issue.time_stats?.time_estimate) || dueDate;

  return {
    iid: issue.iid,
    title: issue.title,
    webUrl: issue.web_url,
    startDate,
    dueDate,
    milestone: issue.milestone?.title || "",
    priority: labelValue(issue.labels || [], "优先级"),
    assignees: (issue.assignees || []).map((assignee) => assignee.name).join("、") || "未分配",
    estimate: secondsToDuration(issue.time_stats?.time_estimate)
  };
}

function buildWeekSegments(days, scheduled) {
  const weekStart = days[0].date;
  const weekEnd = days[6].date;
  const laneEnds = [];
  const visibleLaneLimit = 3;
  let hiddenCount = 0;

  const candidates = scheduled
    .filter((item) => item.startDate <= weekEnd && item.dueDate >= weekStart)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.dueDate.localeCompare(b.dueDate) || b.iid - a.iid);

  const segments = [];

  candidates.forEach((item) => {
    const start = dayjs(item.startDate).isAfter(dayjs(weekStart)) ? item.startDate : weekStart;
    const end = dayjs(item.dueDate).isBefore(dayjs(weekEnd)) ? item.dueDate : weekEnd;
    const startIndex = dayjs(start).diff(dayjs(weekStart), "day");
    const endIndex = dayjs(end).diff(dayjs(weekStart), "day");
    const lane = laneEnds.findIndex((laneEnd) => laneEnd < startIndex);
    const assignedLane = lane >= 0 ? lane : laneEnds.length;

    laneEnds[assignedLane] = endIndex;
    if (assignedLane >= visibleLaneLimit) {
      hiddenCount += 1;
      return;
    }

    segments.push({
      item,
      lane: assignedLane,
      columnStart: startIndex + 1,
      columnEnd: endIndex + 2,
      continuesBefore: item.startDate < weekStart,
      continuesAfter: item.dueDate > weekEnd
    });
  });

  return { segments, hiddenCount, laneCount: Math.max(1, Math.min(visibleLaneLimit, laneEnds.length)) };
}

export function buildCalendar(issues, month) {
  const monthStart = dayjs(`${month}-01`);
  const firstDayOffset = (monthStart.day() + 6) % 7;
  let cursor = monthStart.subtract(firstDayOffset, "day");
  const monthEnd = monthStart.endOf("month");
  const scheduled = issues.filter((issue) => issue.due_date).map(issueCalendarItem);
  const unscheduled = issues.filter((issue) => !issue.due_date).map(issueCalendarItem);
  const weeks = [];

  for (let weekIndex = 0; weekIndex < 6; weekIndex += 1) {
    const days = [];

    for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
      const date = cursor.format("YYYY-MM-DD");
      days.push({
        date,
        day: cursor.date(),
        inMonth: cursor.month() === monthStart.month(),
        isToday: date === dayjs().format("YYYY-MM-DD"),
        isWorkday: isWorkday(date),
        items: scheduled.filter((item) => item.startDate <= date && item.dueDate >= date)
      });
      cursor = cursor.add(1, "day");
    }

    weeks.push({
      days,
      ...buildWeekSegments(days, scheduled)
    });
    if (cursor.isAfter(monthEnd) && cursor.day() === 1) break;
  }

  return {
    month,
    title: monthStart.format("YYYY年MM月"),
    previousMonth: monthStart.subtract(1, "month").format("YYYY-MM"),
    nextMonth: monthStart.add(1, "month").format("YYYY-MM"),
    weeks,
    unscheduled
  };
}
