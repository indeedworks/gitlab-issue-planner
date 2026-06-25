const table = document.querySelector(".issue-table");
const toast = document.querySelector("#toast");
const editModeToggle = document.querySelector("#editModeToggle");
let editMode = false;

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

async function patchIssue(projectId, issueIid, field, value) {
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/issues/${issueIid}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ field, value })
  });

  const result = await response.json();
  if (!response.ok || !result.ok) {
    throw new Error(result.message || "更新失败");
  }
  return result;
}

if (table) {
  const projectId = table.dataset.projectId;
  const editableCells = [...table.querySelectorAll(".editable-cell")];

  function setControlEditable(control, enabled) {
    control.disabled = !enabled;
    control.closest("td")?.classList.toggle("editing-cell", enabled);
  }

  function setEditMode(enabled) {
    editMode = enabled;
    editableCells.forEach((control) => setControlEditable(control, enabled));
    table.classList.toggle("edit-mode", enabled);
    if (editModeToggle) {
      editModeToggle.textContent = enabled ? "关闭编辑" : "开启编辑";
      editModeToggle.setAttribute("aria-pressed", String(enabled));
    }
  }

  editModeToggle?.addEventListener("click", () => {
    setEditMode(!editMode);
  });

  table.addEventListener(
    "pointerdown",
    (event) => {
      if (editMode) return;
      const control = event.target.closest("td")?.querySelector(".editable-cell");
      if (!control) return;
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
      await patchIssue(projectId, issueIid, field, target.value);
      target.classList.remove("error");
      showToast("已更新");
    } catch (error) {
      target.classList.add("error");
      showToast(error.message, "error");
    } finally {
      target.classList.remove("saving");
      target.disabled = false;
      if (!editMode) setControlEditable(target, false);
    }
  });

  table.addEventListener(
    "focusout",
    (event) => {
      const target = event.target;
      if (editMode || !target.classList?.contains("editable-cell") || target.classList.contains("saving")) return;
      window.setTimeout(() => setControlEditable(target, false), 120);
    },
    true
  );

  setEditMode(false);
}
