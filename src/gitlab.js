import { URLSearchParams } from "node:url";
import { config } from "./config.js";

function apiUrl(path, params = {}) {
  const url = new URL(`${config.gitlabBaseUrl}/api/v4${path}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  });
  return url;
}

async function parseResponse(response) {
  const contentType = response.headers.get("content-type") || "";
  const body = contentType.includes("application/json") ? await response.json() : await response.text();

  if (!response.ok) {
    const message = typeof body === "string" ? body : body.message || JSON.stringify(body);
    const error = new Error(message || `GitLab request failed: ${response.status}`);
    error.status = response.status;
    error.body = body;
    throw error;
  }

  return body;
}

export function buildAuthorizeUrl(state) {
  const params = new URLSearchParams({
    client_id: config.gitlabClientId,
    redirect_uri: config.gitlabRedirectUri,
    response_type: "code",
    scope: "read_user api",
    state
  });

  return `${config.gitlabBaseUrl}/oauth/authorize?${params.toString()}`;
}

export async function exchangeCodeForToken(code) {
  const response = await fetch(`${config.gitlabBaseUrl}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.gitlabClientId,
      client_secret: config.gitlabClientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: config.gitlabRedirectUri
    })
  });

  return parseResponse(response);
}

export async function refreshAccessToken(refreshToken) {
  const response = await fetch(`${config.gitlabBaseUrl}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.gitlabClientId,
      client_secret: config.gitlabClientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      redirect_uri: config.gitlabRedirectUri
    })
  });

  return parseResponse(response);
}

export async function gitlabRequest(session, path, options = {}) {
  const token = session.token?.access_token;
  if (!token) {
    const error = new Error("Not authenticated");
    error.status = 401;
    throw error;
  }

  const url = path.startsWith("http") ? path : apiUrl(path, options.params);
  const response = await fetch(url, {
    method: options.method || "GET",
    headers: {
      authorization: `Bearer ${token}`,
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers || {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  return parseResponse(response);
}

export async function getCurrentUser(session) {
  return gitlabRequest(session, "/user");
}

export async function listProjects(session, search = "") {
  return gitlabRequest(session, "/projects", {
    params: {
      membership: true,
      simple: true,
      order_by: "last_activity_at",
      sort: "desc",
      search,
      per_page: 100
    }
  });
}

export async function getProject(session, projectId) {
  return gitlabRequest(session, `/projects/${encodeURIComponent(projectId)}`);
}

export async function getIssue(session, projectId, issueIid) {
  return gitlabRequest(session, `/projects/${encodeURIComponent(projectId)}/issues/${issueIid}`);
}

export async function listProjectMembers(session, projectId) {
  const [members, inherited] = await Promise.all([
    gitlabRequest(session, `/projects/${encodeURIComponent(projectId)}/members`, {
      params: { per_page: 100 }
    }).catch(() => []),
    gitlabRequest(session, `/projects/${encodeURIComponent(projectId)}/members/all`, {
      params: { per_page: 100 }
    }).catch(() => [])
  ]);

  const byId = new Map();
  [...members, ...inherited].forEach((member) => byId.set(member.id, member));
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
}

export async function listMilestones(session, projectId) {
  return gitlabRequest(session, `/projects/${encodeURIComponent(projectId)}/milestones`, {
    params: { state: "active", per_page: 100 }
  }).catch(() => []);
}

export async function listIssues(session, projectId, filters = {}) {
  const issues = await gitlabRequest(session, `/projects/${encodeURIComponent(projectId)}/issues`, {
    params: {
      state: "opened",
      scope: "all",
      milestone: filters.milestone,
      search: filters.search,
      labels: filters.priority ? `优先级：${filters.priority}` : undefined,
      order_by: filters.orderBy === "due_date" ? "due_date" : "created_at",
      sort: filters.sort || "asc",
      per_page: 100
    }
  });

  return issues.sort((a, b) => {
    if (filters.orderBy === "due_date") {
      const aTime = a.due_date ? new Date(a.due_date).getTime() : Number.MAX_SAFE_INTEGER;
      const bTime = b.due_date ? new Date(b.due_date).getTime() : Number.MAX_SAFE_INTEGER;
      return aTime - bTime || a.iid - b.iid;
    }
    return a.iid - b.iid;
  });
}

export async function updateIssue(session, projectId, issueIid, body) {
  return gitlabRequest(session, `/projects/${encodeURIComponent(projectId)}/issues/${issueIid}`, {
    method: "PUT",
    body
  });
}

export async function setTimeEstimate(session, projectId, issueIid, duration) {
  return gitlabRequest(
    session,
    `/projects/${encodeURIComponent(projectId)}/issues/${issueIid}/time_estimate?duration=${encodeURIComponent(duration || "0h")}`,
    { method: "POST" }
  );
}
