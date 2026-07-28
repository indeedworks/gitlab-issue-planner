import { URLSearchParams } from "node:url";
import { config } from "./config.js";
import { inferPlanStart } from "./dates.js";
import { comparePriorityValues, labelValue } from "./labels.js";

const tokenRefreshes = new WeakMap();
export const NO_MILESTONE_FILTER = "__none__";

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
    if (body?.error) error.code = body.error;
    throw error;
  }

  return body;
}

function isExpiredTokenError(error) {
  if (error.status !== 401) return false;
  if (error.body?.error === "invalid_token") return true;
  const description = error.body?.error_description || error.message || "";
  return /token is expired|invalid_token/i.test(description);
}

function saveSession(session) {
  return new Promise((resolve, reject) => {
    if (typeof session.save !== "function") return resolve();
    session.save((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function sessionExpiredError(cause) {
  const error = new Error("GitLab session expired. Please sign in again.");
  error.status = 401;
  error.code = "SESSION_EXPIRED";
  error.cause = cause;
  return error;
}

async function refreshSessionToken(session) {
  if (!session.token?.refresh_token) throw sessionExpiredError();

  if (!tokenRefreshes.has(session)) {
    const refreshPromise = (async () => {
      const refreshed = await refreshAccessToken(session.token.refresh_token);
      session.token = { ...session.token, ...refreshed };
      await saveSession(session);
      return session.token;
    })().finally(() => {
      tokenRefreshes.delete(session);
    });

    tokenRefreshes.set(session, refreshPromise);
  }

  return tokenRefreshes.get(session);
}

export function buildAuthorizeUrl(state, redirectUri = config.gitlabRedirectUri) {
  const params = new URLSearchParams({
    client_id: config.gitlabClientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "read_user api",
    state
  });

  return `${config.gitlabBaseUrl}/oauth/authorize?${params.toString()}`;
}

export async function exchangeCodeForToken(code, redirectUri = config.gitlabRedirectUri) {
  const response = await fetch(`${config.gitlabBaseUrl}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.gitlabClientId,
      client_secret: config.gitlabClientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri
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
  const request = (accessToken) => fetch(url, {
    method: options.method || "GET",
    headers: {
      authorization: `Bearer ${accessToken}`,
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers || {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  try {
    return await parseResponse(await request(token));
  } catch (error) {
    if (!isExpiredTokenError(error)) throw error;

    if (session.token?.access_token && session.token.access_token !== token) {
      return parseResponse(await request(session.token.access_token));
    }

    try {
      await refreshSessionToken(session);
    } catch (refreshError) {
      session.token = null;
      await saveSession(session).catch(() => {});
      throw sessionExpiredError(refreshError);
    }

    return parseResponse(await request(session.token.access_token));
  }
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

export async function listIssueNotes(session, projectId, issueIid) {
  const notes = [];
  let page = 1;

  while (true) {
    const result = await gitlabRequest(
      session,
      `/projects/${encodeURIComponent(projectId)}/issues/${issueIid}/notes`,
      {
        params: {
          order_by: "created_at",
          sort: "asc",
          per_page: 100,
          page
        }
      }
    );
    notes.push(...result.filter((note) => !note.system));
    if (result.length < 100) break;
    page += 1;
  }

  return notes;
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

export async function listProjectLabels(session, projectId) {
  return gitlabRequest(session, `/projects/${encodeURIComponent(projectId)}/labels`, {
    params: { per_page: 100 }
  }).catch(() => []);
}

export async function listIssues(session, projectId, filters = {}) {
  const milestoneParams = filters.milestone === NO_MILESTONE_FILTER
    ? { milestone_id: "None" }
    : { milestone: filters.milestone };

  const issues = await gitlabRequest(session, `/projects/${encodeURIComponent(projectId)}/issues`, {
    params: {
      state: filters.includeClosed ? "all" : "opened",
      scope: "all",
      ...milestoneParams,
      search: filters.search,
      labels: filters.priority ? `优先级：${filters.priority}` : undefined,
      order_by: filters.orderBy === "due_date" ? "due_date" : "created_at",
      sort: filters.orderBy === "due_date" ? "asc" : "desc",
      per_page: 100
    }
  });

  return issues.sort((a, b) => {
    if (filters.orderBy === "priority") {
      const priorityComparison = comparePriorityValues(
        labelValue(a.labels || [], "优先级"),
        labelValue(b.labels || [], "优先级")
      );
      return priorityComparison || b.iid - a.iid;
    }
    if (filters.orderBy === "plan_start") {
      const aPlanStart = inferPlanStart(a.due_date, a.time_stats?.time_estimate);
      const bPlanStart = inferPlanStart(b.due_date, b.time_stats?.time_estimate);
      const aTime = aPlanStart ? new Date(aPlanStart).getTime() : Number.MAX_SAFE_INTEGER;
      const bTime = bPlanStart ? new Date(bPlanStart).getTime() : Number.MAX_SAFE_INTEGER;
      return aTime - bTime || a.iid - b.iid;
    }
    if (filters.orderBy === "due_date") {
      const aTime = a.due_date ? new Date(a.due_date).getTime() : Number.MAX_SAFE_INTEGER;
      const bTime = b.due_date ? new Date(b.due_date).getTime() : Number.MAX_SAFE_INTEGER;
      return aTime - bTime || a.iid - b.iid;
    }
    return b.iid - a.iid;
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
