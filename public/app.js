const table = document.querySelector(".issue-table");
const toast = document.querySelector("#toast");
const userMenuButton = document.querySelector(".user-menu-button");
const userMenuPopover = document.querySelector(".user-menu-popover");
const topbarFilterControls = document.querySelector(".topbar-filter-controls");
const modeLinks = [...document.querySelectorAll("[data-mode-link]")];
const newIssueLink = document.querySelector("[data-new-issue-link]");
const acceptanceFilterLink = document.querySelector("[data-acceptance-filter]");
const issueCount = document.querySelector("[data-issue-count]");
let filterPopover;
const activeFilters = new Map();
let issuePreview;
let issuePreviewOverlay;
let issuePreviewTimer;
let issuePreviewCloseTimer;
let issuePreviewSuppressUntil = 0;

function showToast(message, kind = "ok") {
  if (!toast) return;
  toast.textContent = message;
  toast.className = `toast ${kind}`;
  toast.hidden = false;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => {
    toast.hidden = true;
  }, 2200);
}

function ensureIssuePreview() {
  if (issuePreview) return issuePreview;

  issuePreviewOverlay = document.createElement("div");
  issuePreviewOverlay.className = "issue-preview-overlay";
  issuePreviewOverlay.hidden = true;
  issuePreviewOverlay.addEventListener("click", hideIssuePreview);
  document.body.append(issuePreviewOverlay);

  issuePreview = document.createElement("section");
  issuePreview.className = "issue-preview-popover";
  issuePreview.hidden = true;
  issuePreview.innerHTML = `
    <div class="issue-preview-header">
      <div class="issue-preview-title"></div>
      <div class="issue-preview-actions">
        <a class="issue-preview-open" href="#" target="_blank" rel="noreferrer">打开</a>
        <button class="issue-preview-refresh" type="button" aria-label="刷新预览" title="刷新预览">刷新</button>
        <button class="issue-preview-close" type="button" aria-label="关闭预览">×</button>
      </div>
    </div>
    <iframe class="issue-preview-frame" title="GitLab preview"></iframe>
  `;
  document.body.append(issuePreview);

  issuePreview.addEventListener("pointerenter", () => {
    window.clearTimeout(issuePreviewCloseTimer);
  });
  const frame = issuePreview.querySelector(".issue-preview-frame");
  const refreshButton = issuePreview.querySelector(".issue-preview-refresh");
  refreshButton.addEventListener("click", () => {
    if (!frame.src) return;
    refreshButton.disabled = true;
    refreshButton.textContent = "刷新中…";
    frame.src = frame.src;
  });
  frame.addEventListener("load", () => {
    refreshButton.disabled = false;
    refreshButton.textContent = "刷新";
  });
  issuePreview.querySelector(".issue-preview-close").addEventListener("click", hideIssuePreview);
  return issuePreview;
}

function positionIssuePreview(trigger) {
  const preview = ensureIssuePreview();
  const rect = trigger.getBoundingClientRect();
  const margin = 14;
  const preferredLeft = rect.right + 10;
  const maxLeft = window.innerWidth - preview.offsetWidth - margin;
  preview.style.left = `${Math.max(margin, Math.min(preferredLeft, maxLeft))}px`;
  preview.style.top = `${margin}px`;
}

function showIssuePreview(trigger) {
  const preview = ensureIssuePreview();
  const url = httpsUrl(trigger.dataset.issuePreviewUrl || trigger.href);
  const title = trigger.dataset.issuePreviewTitle || trigger.textContent.trim();
  const frame = preview.querySelector(".issue-preview-frame");
  const openLink = preview.querySelector(".issue-preview-open");

  preview.querySelector(".issue-preview-title").textContent = title;
  openLink.href = url;
  if (frame.src !== url) frame.src = url;
  issuePreviewOverlay.hidden = false;
  preview.hidden = false;
  positionIssuePreview(trigger);
}

function httpsUrl(value) {
  try {
    const url = new URL(value, window.location.href);
    url.protocol = "https:";
    return url.toString();
  } catch {
    return value;
  }
}

function hideIssuePreview() {
  window.clearTimeout(issuePreviewTimer);
  window.clearTimeout(issuePreviewCloseTimer);
  if (issuePreviewOverlay) issuePreviewOverlay.hidden = true;
  if (issuePreview) issuePreview.hidden = true;
}

function scheduleIssuePreviewClose() {
  window.clearTimeout(issuePreviewCloseTimer);
  issuePreviewCloseTimer = window.setTimeout(() => {
    if (issuePreview?.matches(":hover")) return;
    hideIssuePreview();
  }, 180);
}

function scheduleIssuePreview(trigger) {
  if (Date.now() < issuePreviewSuppressUntil) return;
  window.clearTimeout(issuePreviewTimer);
  window.clearTimeout(issuePreviewCloseTimer);
  issuePreviewTimer = window.setTimeout(() => showIssuePreview(trigger), 1000);
}

function suppressIssuePreview() {
  issuePreviewSuppressUntil = Date.now() + 1200;
  window.clearTimeout(issuePreviewTimer);
}

function previewTriggerFromEvent(event) {
  return event.target instanceof Element ? event.target.closest(".issue-preview-trigger") : null;
}

async function patchIssue(projectId, issueIid, field, value, extra = {}) {
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/issues/${issueIid}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ field, value, ...extra })
  });

  const result = await response.json();
  if (response.status === 401 && result.code === "SESSION_EXPIRED") {
    window.location.href = `/?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    throw new Error(result.message || "登录已过期，请重新登录");
  }
  if (!response.ok || !result.ok) {
    throw new Error(result.message || "更新失败");
  }
  return result;
}

function closeUserMenu() {
  if (!userMenuButton || !userMenuPopover) return;
  userMenuButton.setAttribute("aria-expanded", "false");
  userMenuPopover.hidden = true;
}

userMenuButton?.addEventListener("click", (event) => {
  event.stopPropagation();
  const expanded = userMenuButton.getAttribute("aria-expanded") === "true";
  userMenuButton.setAttribute("aria-expanded", String(!expanded));
  userMenuPopover.hidden = expanded;
});

document.addEventListener("click", (event) => {
  if (!userMenuPopover || userMenuPopover.hidden) return;
  if (event.target.closest(".user-menu")) return;
  closeUserMenu();
});

topbarFilterControls?.addEventListener("change", (event) => {
  if (event.target.matches("select, input[type='checkbox']")) {
    topbarFilterControls.requestSubmit();
  }
});

function updateModeLinks() {
  modeLinks.forEach((link) => {
    link.href = `${link.dataset.modeBase}${window.location.search}`;
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key.toLowerCase() !== "i" || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target instanceof Element && event.target.closest("input, textarea, select, button, [contenteditable='true']")) return;
  if (!newIssueLink) return;
  event.preventDefault();
  window.open(newIssueLink.href, "_blank", "noopener");
});

document.addEventListener("pointerover", (event) => {
  const trigger = previewTriggerFromEvent(event);
  if (!trigger) return;
  scheduleIssuePreview(trigger);
});

document.addEventListener("pointerout", (event) => {
  const trigger = previewTriggerFromEvent(event);
  if (!trigger) return;
  if (event.relatedTarget instanceof Element && trigger.contains(event.relatedTarget)) return;
  window.clearTimeout(issuePreviewTimer);
  if (issuePreview && !issuePreview.hidden) return;
  scheduleIssuePreviewClose();
});

document.addEventListener("pointerdown", (event) => {
  if (!previewTriggerFromEvent(event)) return;
  suppressIssuePreview();
});

document.addEventListener("click", (event) => {
  if (!previewTriggerFromEvent(event)) return;
  suppressIssuePreview();
});

window.addEventListener("resize", hideIssuePreview);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") hideIssuePreview();
});

if (table) {
  const projectId = table.dataset.projectId;
  const currentOrderBy = table.dataset.orderBy || "iid";
  const filterButtons = [...table.querySelectorAll(".th-filter")];
  const filterParamPrefix = "hf_";
  const namedPriorityRanks = new Map([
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
  let acceptanceFilterBackup;
  let acceptanceFilterActive = false;
  let issueSelectionAnchor;
  let issueContextMenu;

  function comparePriorityValues(a, b) {
    function priorityRank(value) {
      const normalized = String(value || "").trim().toLowerCase();
      if (!normalized) return { group: 3, rank: 0, value: "" };

      const numbered = normalized.match(/^p(?:riority)?[\s_:：-]*(\d+)$/i);
      if (numbered) return { group: 0, rank: Number(numbered[1]), value: normalized };
      if (namedPriorityRanks.has(normalized)) {
        return { group: 1, rank: namedPriorityRanks.get(normalized), value: normalized };
      }
      return { group: 2, rank: 0, value: normalized };
    }

    const aRank = priorityRank(a);
    const bRank = priorityRank(b);
    return aRank.group - bRank.group
      || aRank.rank - bRank.rank
      || aRank.value.localeCompare(bRank.value, "zh-Hans-CN");
  }

  function issueIid(row) {
    return Number(row.dataset.issueIid) || 0;
  }

  function dateSortValue(row, field) {
    return row.querySelector(`[data-field="${field}"]`)?.value || "";
  }

  function sortIssueRows() {
    if (!["priority", "plan_start", "due_date"].includes(currentOrderBy)) return;

    const rows = [...table.tBodies[0].rows];
    rows.sort((a, b) => {
      if (currentOrderBy === "priority") {
        const comparison = comparePriorityValues(
          a.querySelector('[data-field="priority"]')?.value,
          b.querySelector('[data-field="priority"]')?.value
        );
        return comparison || issueIid(b) - issueIid(a);
      }

      const aDate = dateSortValue(a, currentOrderBy);
      const bDate = dateSortValue(b, currentOrderBy);
      if (!aDate && bDate) return 1;
      if (aDate && !bDate) return -1;
      return aDate.localeCompare(bDate) || issueIid(a) - issueIid(b);
    });
    table.tBodies[0].append(...rows);
  }

  function fieldAffectsCurrentSort(field) {
    if (currentOrderBy === "priority") return field === "priority";
    if (currentOrderBy === "due_date") return field === "due_date" || field === "plan_start";
    if (currentOrderBy === "plan_start") {
      return ["plan_start", "due_date", "estimate_duration", "estimate_hours"].includes(field);
    }
    return false;
  }

  function encodeFilterParam(key) {
    return `${filterParamPrefix}${key}`;
  }

  function cloneFilters(filters) {
    return new Map([...filters.entries()].map(([key, selected]) => [key, new Set(selected)]));
  }

  function currentHeaderParams() {
    const params = new URLSearchParams(window.location.search);
    return [...params.entries()].filter(([key]) => key.startsWith(filterParamPrefix));
  }

  function syncFiltersFromUrl() {
    const params = new URLSearchParams(window.location.search);
    filterButtons.forEach((button) => {
      const key = button.dataset.labelFilter;
      const values = params.getAll(encodeFilterParam(key)).flatMap((value) => value.split(","));
      const selected = values
        .map((value) => value.trim())
        .filter(Boolean)
        .map((value) => (key === "发现者" && value === "我" ? acceptanceFilterLink?.dataset.currentUserFilterName || value : value));
      if (selected.length) activeFilters.set(key, new Set(selected));
    });
  }

  function syncFiltersToUrl(options = {}) {
    const url = new URL(window.location.href);
    [...url.searchParams.keys()].forEach((key) => {
      if (key.startsWith(filterParamPrefix)) url.searchParams.delete(key);
    });
    if (options.headerParams) {
      options.headerParams.forEach(([key, value]) => {
        url.searchParams.append(key, value);
      });
    } else {
      activeFilters.forEach((selected, key) => {
        if (selected.size) url.searchParams.set(encodeFilterParam(key), [...selected].join(","));
      });
      if (options.useCurrentUserAlias) {
        url.searchParams.set(encodeFilterParam("发现者"), "我");
      }
    }
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
    updateModeLinks();
  }

  function updateAcceptanceFilterLink() {
    if (!acceptanceFilterLink) return;
    acceptanceFilterLink.textContent = acceptanceFilterActive ? "返回" : "待我验收/测试";
  }

  function applyAcceptanceFilter() {
    const author = acceptanceFilterLink?.dataset.currentUserFilterName?.trim();
    const status = acceptanceFilterLink?.dataset.acceptanceStatus?.trim();
    if (!author || !status) return;

    if (acceptanceFilterActive) {
      activeFilters.clear();
      acceptanceFilterBackup?.filters.forEach((selected, key) => {
        activeFilters.set(key, new Set(selected));
      });
      const headerParams = acceptanceFilterBackup?.headerParams || [];
      acceptanceFilterBackup = undefined;
      acceptanceFilterActive = false;
      closeFilterPopover();
      applyHeaderFilters();
      syncFiltersToUrl({ headerParams });
      updateAcceptanceFilterLink();
      return;
    }

    acceptanceFilterBackup = {
      filters: cloneFilters(activeFilters),
      headerParams: currentHeaderParams()
    };
    acceptanceFilterActive = true;
    activeFilters.clear();
    activeFilters.set("发现者", new Set([author]));
    activeFilters.set("问题状态", new Set([status]));
    closeFilterPopover();
    applyHeaderFilters();
    syncFiltersToUrl({ useCurrentUserAlias: true });
    updateAcceptanceFilterLink();
  }

  function appendHeaderFiltersToForm(form) {
    form.querySelectorAll("[data-header-filter-hidden]").forEach((input) => input.remove());
    form.querySelectorAll('[data-preserved-query="true"]').forEach((input) => {
      if (input.name.startsWith(filterParamPrefix)) input.remove();
    });
    activeFilters.forEach((selected, key) => {
      if (!selected.size) return;
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = encodeFilterParam(key);
      input.value = acceptanceFilterActive && key === "发现者" ? "我" : [...selected].join(",");
      input.dataset.headerFilterHidden = "true";
      form.append(input);
    });
  }

  function cellValues(cell) {
    const raw = (cell?.hasAttribute("data-label-value") ? cell.dataset.labelValue : cell?.textContent || "").trim();
    if (!raw) return [];
    return raw
      .split("、")
      .map((value) => value.trim())
      .filter(Boolean);
  }

  function columnIndexFor(button) {
    return [...button.closest("tr").children].indexOf(button.closest("th"));
  }

  function updateFilterCounts() {
    filterButtons.forEach((button) => {
      const key = button.dataset.labelFilter;
      const count = activeFilters.get(key)?.size || 0;
      button.classList.toggle("active", count > 0);
      button.querySelector(".filter-count").textContent = count ? String(count) : "";
    });
  }

  function formatEstimateDuration(seconds) {
    const hours = seconds / 3600;
    if (!hours) return "0h";
    if (hours % 160 === 0) return `${hours / 160}mo`;
    if (hours % 40 === 0) return `${hours / 40}w`;
    if (hours % 8 === 0) return `${hours / 8}d`;
    if (Number.isInteger(hours)) return `${hours}h`;
    return `${Math.round(hours * 10) / 10}h`;
  }

  function formatEstimateTotal(seconds) {
    const personDays = Math.round(seconds / 3600 / 8 * 10) / 10;
    return `${personDays} 人/日`;
  }

  function applyHeaderFilters() {
    const rows = [...table.tBodies[0].rows];
    rows.forEach((row) => {
      const visible = filterButtons.every((button) => {
        const selected = activeFilters.get(button.dataset.labelFilter);
        if (!selected?.size) return true;
        const values = cellValues(row.cells[columnIndexFor(button)]);
        return values.some((value) => selected.has(value));
      });
      row.hidden = !visible;
    });
    const visibleRows = rows.filter((row) => !row.hidden);
    if (issueCount) {
      const totalSeconds = visibleRows.reduce(
        (total, row) => total + (Number(row.dataset.estimateSeconds) || 0),
        0
      );
      issueCount.textContent = `${visibleRows.length} 个 issues - ${formatEstimateTotal(totalSeconds)}`;
    }
    updateFilterCounts();
  }

  function closeFilterPopover() {
    filterPopover?.remove();
    filterPopover = undefined;
  }

  function renderFilterPopover(button) {
    closeFilterPopover();

    const key = button.dataset.labelFilter;
    const columnIndex = columnIndexFor(button);
    const values = [...new Set([...table.tBodies[0].rows].flatMap((row) => cellValues(row.cells[columnIndex])))]
      .sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
    const selected = new Set(activeFilters.get(key) || []);

    filterPopover = document.createElement("div");
    filterPopover.className = "filter-popover";
    filterPopover.innerHTML = `
      <div class="filter-popover-title">${key}</div>
      <div class="filter-options"></div>
      <div class="filter-actions">
        <button type="button" data-action="clear">清空</button>
      </div>
    `;

    const options = filterPopover.querySelector(".filter-options");
    if (!values.length) {
      options.innerHTML = '<div class="empty-filter">暂无可筛选值</div>';
    } else {
      values.forEach((value) => {
        const label = document.createElement("label");
        label.className = "filter-option";
        label.innerHTML = `<input type="checkbox" value=""><span></span>`;
        const input = label.querySelector("input");
        input.value = value;
        input.checked = selected.has(value);
        label.querySelector("span").textContent = value;
        options.append(label);
      });
    }

    document.body.append(filterPopover);
    const rect = button.getBoundingClientRect();
    filterPopover.style.left = `${Math.min(rect.left, window.innerWidth - filterPopover.offsetWidth - 12)}px`;
    filterPopover.style.top = `${rect.bottom + 6}px`;

    filterPopover.addEventListener("change", (event) => {
      if (event.target.type !== "checkbox") return;
      const next = new Set(
        [...filterPopover.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value)
      );
      if (next.size) activeFilters.set(key, next);
      else activeFilters.delete(key);
      applyHeaderFilters();
      syncFiltersToUrl();
    });

    filterPopover.addEventListener("click", (event) => {
      if (event.target.dataset.action !== "clear") return;
      activeFilters.delete(key);
      closeFilterPopover();
      applyHeaderFilters();
      syncFiltersToUrl();
    });
  }

  function syncDateInputEmptyState(control) {
    if (control.matches('input[type="date"]')) {
      control.dataset.empty = control.value ? "false" : "true";
    }
  }

  function setControlEditable(control, enabled) {
    syncDateInputEmptyState(control);
    control.disabled = !enabled;
    control.closest("td")?.classList.toggle("editing-cell", enabled);
  }

  function issueRows() {
    return [...table.tBodies[0].rows];
  }

  function selectedIssueRows() {
    return issueRows().filter((row) => row.classList.contains("selected-issue"));
  }

  function setIssueSelected(row, selected) {
    row.classList.toggle("selected-issue", selected);
    row.setAttribute("aria-selected", String(selected));
  }

  function clearIssueSelection() {
    selectedIssueRows().forEach((row) => setIssueSelected(row, false));
  }

  function selectIssueRange(row, additive) {
    const rows = issueRows().filter((candidate) => !candidate.hidden);
    const anchorIndex = rows.indexOf(issueSelectionAnchor);
    const rowIndex = rows.indexOf(row);
    if (anchorIndex < 0 || rowIndex < 0) {
      if (!additive) clearIssueSelection();
      setIssueSelected(row, true);
      return;
    }

    if (!additive) clearIssueSelection();
    const [start, end] = anchorIndex < rowIndex ? [anchorIndex, rowIndex] : [rowIndex, anchorIndex];
    rows.slice(start, end + 1).forEach((candidate) => setIssueSelected(candidate, true));
  }

  function closeIssueContextMenu() {
    issueContextMenu?.remove();
    issueContextMenu = undefined;
  }

  async function writeClipboard(text) {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }

    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    if (!copied) throw new Error("复制失败，请检查浏览器剪贴板权限");
  }

  async function copySelectedIssueLinks(rows) {
    const text = rows.map((row) => row.dataset.issueUrl).join("\n");
    await writeClipboard(text);
    showToast(`已复制 ${rows.length} 个链接`);
  }

  async function copySelectedIssueTitlesAndLinks(rows) {
    const text = rows
      .map((row) => `${row.dataset.issueTitle}\n${row.dataset.issueUrl}`)
      .join("\n\n");
    await writeClipboard(text);
    showToast(`已复制 ${rows.length} 个 Issue 的标题和链接`);
  }

  async function copySelectedIssueTitles(rows) {
    const text = rows.map((row) => row.dataset.issueTitle).join("\n");
    await writeClipboard(text);
    showToast(`已复制 ${rows.length} 个标题`);
  }

  function escapeDoubleQuotedShellText(value) {
    return value.replace(/[\\"$`!]/g, "\\$&");
  }

  async function copyGitCommitCommand(rows) {
    const issueIds = rows.map((row) => `#${row.dataset.issueIid}`).join(",");
    const titles = rows.map((row) => row.dataset.issueTitle).join("；");
    const message = escapeDoubleQuotedShellText(`${issueIds},${titles}`);
    await writeClipboard(`git commit -m "${message}"`);
    showToast("已复制 Git 提交命令");
  }

  function pdfFilenameFromResponse(response, row) {
    const disposition = response.headers.get("content-disposition") || "";
    const encodedMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    if (encodedMatch) {
      try {
        return decodeURIComponent(encodedMatch[1]);
      } catch {
        // Fall back to a locally generated filename.
      }
    }
    const safeTitle = (row.dataset.issueTitle || "Issue").replace(/[\\/:*?"<>|]/g, "-").slice(0, 80);
    return `#${row.dataset.issueIid}-${safeTitle}.pdf`;
  }

  async function exportIssuePdf(row) {
    showToast("正在生成 Issue PDF…");
    row.classList.add("issue-pdf-exporting");

    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/issues/${row.dataset.issueIid}/pdf`
      );
      if (!response.ok) {
        const contentType = response.headers.get("content-type") || "";
        const result = contentType.includes("application/json") ? await response.json() : {};
        if (response.status === 401 && result.code === "SESSION_EXPIRED") {
          window.location.href = `/?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`;
          throw new Error(result.message || "登录已过期，请重新登录");
        }
        throw new Error(result.message || "PDF 生成失败");
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = pdfFilenameFromResponse(response, row);
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      showToast("Issue PDF 已导出");
    } finally {
      row.classList.remove("issue-pdf-exporting");
    }
  }

  function updateIssueRowState(row, state) {
    const closed = state === "closed";
    row.dataset.issueState = state;
    row.classList.toggle("closed-issue", closed);

    const titleCell = row.querySelector(".issue-title-cell");
    let badge = titleCell?.querySelector(".issue-state-badge");
    if (closed && titleCell && !badge) {
      badge = document.createElement("span");
      badge.className = "issue-state-badge";
      badge.textContent = "已关闭";
      titleCell.append(" ", badge);
    } else if (!closed) {
      badge?.remove();
    }
  }

  async function changeSelectedIssueStates(rows, stateEvent) {
    const targetState = stateEvent === "close" ? "closed" : "opened";
    const applicableRows = rows.filter((row) => row.dataset.issueState !== targetState);
    if (!applicableRows.length) return;

    closeIssueContextMenu();
    applicableRows.forEach((row) => row.classList.add("issue-state-saving"));
    const results = new Array(applicableRows.length);
    let nextIndex = 0;
    async function updateNextIssue() {
      while (nextIndex < applicableRows.length) {
        const index = nextIndex;
        nextIndex += 1;
        try {
          results[index] = {
            status: "fulfilled",
            value: await patchIssue(projectId, applicableRows[index].dataset.issueIid, "state_event", stateEvent)
          };
        } catch (reason) {
          results[index] = { status: "rejected", reason };
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(5, applicableRows.length) }, updateNextIssue));

    let successCount = 0;
    const failures = [];
    results.forEach((result, index) => {
      const row = applicableRows[index];
      row.classList.remove("issue-state-saving");
      if (result.status === "fulfilled") {
        successCount += 1;
        updateIssueRowState(row, result.value.issue?.state || targetState);
      } else {
        failures.push(`#${row.dataset.issueIid}：${result.reason?.message || "操作失败"}`);
      }
    });

    if (failures.length) {
      showToast(`成功 ${successCount} 个，失败 ${failures.length} 个：${failures.join("；")}`, "error");
    } else {
      showToast(`${stateEvent === "close" ? "已关闭" : "已重启"} ${successCount} 个 Issues`);
    }
  }

  function addIssueContextAction(menu, label, action, rows) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.action = action;
    button.textContent = label;
    button.addEventListener("click", async () => {
      try {
        if (action === "copy-title") await copySelectedIssueTitles(rows);
        else if (action === "copy-link") await copySelectedIssueLinks(rows);
        else if (action === "copy-title-link") await copySelectedIssueTitlesAndLinks(rows);
        else if (action === "copy-commit") await copyGitCommitCommand(rows);
        else if (action === "export-pdf") await exportIssuePdf(rows[0]);
        else await changeSelectedIssueStates(rows, action);
      } catch (error) {
        showToast(error.message || "操作失败", "error");
      } finally {
        closeIssueContextMenu();
      }
    });
    menu.append(button);
  }

  function showIssueContextMenu(event) {
    const titleCell = event.target.closest("td.issue-title-cell");
    const row = titleCell?.closest("tr");
    if (!row) return;

    event.preventDefault();
    closeIssueContextMenu();
    closeFilterPopover();

    if (!row.classList.contains("selected-issue")) {
      clearIssueSelection();
      setIssueSelected(row, true);
      issueSelectionAnchor = row;
    }

    const rows = selectedIssueRows();
    const openedCount = rows.filter((candidate) => candidate.dataset.issueState !== "closed").length;
    const closedCount = rows.length - openedCount;
    issueContextMenu = document.createElement("div");
    issueContextMenu.className = "issue-context-menu";
    issueContextMenu.setAttribute("role", "menu");

    addIssueContextAction(issueContextMenu, `复制标题（${rows.length}）`, "copy-title", rows);
    addIssueContextAction(issueContextMenu, `复制 Issues 链接（${rows.length}）`, "copy-link", rows);
    addIssueContextAction(issueContextMenu, `复制标题和链接（${rows.length}）`, "copy-title-link", rows);
    addIssueContextAction(issueContextMenu, `复制 Git 提交命令（${rows.length}）`, "copy-commit", rows);
    if (rows.length === 1) {
      addIssueContextAction(issueContextMenu, "导出 Issue PDF", "export-pdf", [row]);
    }
    if (openedCount) {
      const label = closedCount ? `关闭开启的 Issues（${openedCount}）` : `关闭 Issues（${openedCount}）`;
      addIssueContextAction(issueContextMenu, label, "close", rows);
    }
    if (closedCount) {
      const label = openedCount ? `重启已关闭的 Issues（${closedCount}）` : `重启 Issues（${closedCount}）`;
      addIssueContextAction(issueContextMenu, label, "reopen", rows);
    }

    document.body.append(issueContextMenu);
    const left = Math.min(event.clientX, window.innerWidth - issueContextMenu.offsetWidth - 8);
    const top = Math.min(event.clientY, window.innerHeight - issueContextMenu.offsetHeight - 8);
    issueContextMenu.style.left = `${Math.max(8, left)}px`;
    issueContextMenu.style.top = `${Math.max(8, top)}px`;
  }

  filterButtons.forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      renderFilterPopover(button);
    });
  });

  acceptanceFilterLink?.addEventListener("click", (event) => {
    event.preventDefault();
    applyAcceptanceFilter();
  });

  document.addEventListener("click", (event) => {
    if (!filterPopover || filterPopover.contains(event.target)) return;
    closeFilterPopover();
  });

  table.addEventListener("click", (event) => {
    const titleCell = event.target.closest("td.issue-title-cell");
    const row = titleCell?.closest("tr");
    if (!row) return;

    if (event.shiftKey && issueSelectionAnchor) {
      selectIssueRange(row, event.metaKey || event.ctrlKey);
    } else if (event.metaKey || event.ctrlKey) {
      setIssueSelected(row, !row.classList.contains("selected-issue"));
      issueSelectionAnchor = row;
    } else {
      clearIssueSelection();
      setIssueSelected(row, true);
      issueSelectionAnchor = row;
    }
  });

  table.addEventListener("contextmenu", showIssueContextMenu);

  document.addEventListener("pointerdown", (event) => {
    if (!issueContextMenu || issueContextMenu.contains(event.target)) return;
    closeIssueContextMenu();
  });

  window.addEventListener("blur", closeIssueContextMenu);
  window.addEventListener("resize", closeIssueContextMenu);
  table.closest(".table-shell")?.addEventListener("scroll", closeIssueContextMenu, { passive: true });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeIssueContextMenu();
  });

  topbarFilterControls?.addEventListener("submit", () => {
    appendHeaderFiltersToForm(topbarFilterControls);
  });

  table.addEventListener(
    "pointerdown",
    (event) => {
      const control = event.target.closest("td")?.querySelector(".editable-cell");
      if (!control) return;
      if (control.dataset.field === "boolean_label") {
        control.dataset.originalValue = control.value;
      }
      setControlEditable(control, true);
      window.setTimeout(() => {
        control.focus();
        if (control.tagName === "INPUT") control.showPicker?.();
      }, 0);
    },
    true
  );

  table.addEventListener("change", async (event) => {
    const target = event.target;
    const field = target.dataset.field;
    if (!field) return;

    const row = target.closest("tr");
    const issueIid = row?.dataset.issueIid;
    if (!issueIid) return;

    target.classList.add("saving");
    target.disabled = true;

    try {
      const extra = field === "boolean_label" ? { label: target.dataset.label } : {};
      const result = await patchIssue(projectId, issueIid, field, target.value, extra);
      if (field === "plan_start" && result.due_date !== undefined) {
        const dueDateInput = row.querySelector('[data-field="due_date"]');
        if (dueDateInput) {
          dueDateInput.value = result.due_date || "";
          syncDateInputEmptyState(dueDateInput);
        }
      }
      if ((field === "due_date" || field === "estimate_duration" || field === "estimate_hours") && result.plan_start !== undefined) {
        const planStartInput = row.querySelector('[data-field="plan_start"]');
        if (planStartInput) {
          planStartInput.value = result.plan_start || "";
          syncDateInputEmptyState(planStartInput);
        }
      }
      if (field === "estimate_duration" || field === "estimate_hours") {
        const estimateSeconds = Number(result.issue?.time_stats?.time_estimate) || 0;
        row.dataset.estimateSeconds = String(estimateSeconds);
        target.value = estimateSeconds ? formatEstimateDuration(estimateSeconds) : "";
        applyHeaderFilters();
      }
      if (field === "milestone_id") {
        const cell = target.closest("td");
        cell.dataset.labelValue = result.issue?.milestone?.title || "无里程碑";
      }
      if (field === "issue_status") {
        const cell = target.closest("td");
        cell.dataset.labelValue = result.value || target.value;
        if (result.labelColor?.color) cell.style.setProperty("--issue-status-fg", result.labelColor.color);
        else cell.style.removeProperty("--issue-status-fg");
        target.dataset.empty = target.value ? "false" : "true";
        applyHeaderFilters();
      }
      if (field === "priority") {
        const cell = target.closest("td");
        cell.dataset.labelValue = result.value || target.value;
        target.dataset.empty = target.value ? "false" : "true";
        applyHeaderFilters();
      }
      if (field === "boolean_label") {
        const cell = target.closest("td");
        cell.dataset.labelValue = target.value === "是" ? "是" : "";
        target.dataset.empty = target.value === "是" ? "false" : "true";
        applyHeaderFilters();
      }
      if (fieldAffectsCurrentSort(field)) sortIssueRows();
      target.classList.remove("error");
      showToast("已更新");
    } catch (error) {
      if (field === "boolean_label" && target.dataset.originalValue !== undefined) {
        target.value = target.dataset.originalValue;
      }
      target.classList.add("error");
      showToast(error.message, "error");
    } finally {
      if (field === "boolean_label") delete target.dataset.originalValue;
      target.classList.remove("saving");
      target.disabled = false;
      setControlEditable(target, false);
    }
  });

  table.addEventListener(
    "focusout",
    (event) => {
      const target = event.target;
      if (!target.classList?.contains("editable-cell") || target.classList.contains("saving")) return;
      window.setTimeout(() => {
        if (target.dataset.field === "boolean_label" && target.dataset.originalValue !== undefined) {
          target.value = target.dataset.originalValue;
          delete target.dataset.originalValue;
        }
        setControlEditable(target, false);
      }, 120);
    },
    true
  );

  syncFiltersFromUrl();
  table.querySelectorAll('input[type="date"]').forEach(syncDateInputEmptyState);
  issueRows().forEach((row) => row.setAttribute("aria-selected", "false"));
  applyHeaderFilters();
  updateModeLinks();
}
