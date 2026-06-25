const table = document.querySelector(".issue-table");
const toast = document.querySelector("#toast");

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
    }
  });
}
