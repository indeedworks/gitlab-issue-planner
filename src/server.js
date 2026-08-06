import crypto from "node:crypto";
import express from "express";
import session from "express-session";
import morgan from "morgan";
import { createClient } from "redis";
import { RedisStore } from "connect-redis";
import { config, assertConfig } from "./config.js";
import {
  buildAuthorizeUrl,
  exchangeCodeForToken,
  getCurrentUser,
  getIssue,
  getProject,
  listIssueNotes,
  listIssues,
  listMilestones,
  listProjectLabels,
  listProjectMembers,
  listProjects,
  NO_MILESTONE_FILTER,
  setTimeEstimate,
  updateIssue
} from "./gitlab.js";
import { buildIssuePdfHtml, generateIssuePdf, issuePdfFilename } from "./issue-pdf.js";
import {
  buildLabelColumns,
  issueLabelMap,
  labelValue,
  scopedLabelColorMap,
  scopedLabelValues,
  setBooleanLabel,
  setScopedLabel,
  splitLabel
} from "./labels.js";
import { inferDueDate, inferPlanStart, normalizeGitLabDuration, secondsToDuration } from "./dates.js";
import { applyHeaderFilters, buildCalendar, headerFiltersFromQuery } from "./calendar.js";

const app = express();
const missingConfig = assertConfig();
const oauthCodeExchanges = new Map();

app.set("trust proxy", true);
app.set("view engine", "ejs");
app.set("views", new URL("../views", import.meta.url).pathname);
app.use(express.static(new URL("../public", import.meta.url).pathname));
app.use(express.static(new URL("../favicon", import.meta.url).pathname));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(morgan("dev"));

let store;
if (config.redisUrl) {
  const redisClient = createClient({ url: config.redisUrl });
  redisClient.connect().catch((error) => console.error("Redis connection failed", error));
  store = new RedisStore({ client: redisClient });
}

app.use(
  session({
    store,
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax"
    }
  })
);

app.use((req, res, next) => {
  const acceptanceIssueAuthor = req.session.user?.name || req.session.user?.username || "";
  const acceptanceIssueStatus = "提交测试";
  const acceptanceIssueParams = new URLSearchParams(req.query);
  [...acceptanceIssueParams.keys()].forEach((key) => {
    if (key.startsWith("hf_")) acceptanceIssueParams.delete(key);
  });
  if (acceptanceIssueAuthor) {
    acceptanceIssueParams.set("hf_发现者", "我");
    acceptanceIssueParams.set("hf_问题状态", acceptanceIssueStatus);
  }
  const acceptanceIssueQuery = acceptanceIssueParams.toString();

  res.locals.user = req.session.user;
  res.locals.gitlabBaseUrl = config.gitlabBaseUrl;
  res.locals.missingConfig = missingConfig;
  res.locals.currentQueryString = req.url.includes("?") ? `?${req.url.split("?")[1]}` : "";
  res.locals.isCalendarMode = req.path.endsWith("/calendar");
  res.locals.currentUserFilterName = acceptanceIssueAuthor;
  res.locals.acceptanceIssueStatus = acceptanceIssueStatus;
  res.locals.acceptanceIssueQueryString = acceptanceIssueQuery ? `?${acceptanceIssueQuery}` : "";
  res.locals.preservedTopbarParams = Object.entries(req.query)
    .filter(([key]) => !["milestone", "priority", "orderBy", "includeClosed"].includes(key))
    .flatMap(([key, value]) => (Array.isArray(value) ? value : [value]).map((item) => [key, item]));
  next();
});

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function safeReturnTo(value) {
  if (typeof value !== "string") return "/";
  if (!value.startsWith("/") || value.startsWith("//")) return "/";
  if (value.startsWith("/auth/")) return "/";
  return value;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function redirectWithLink(res, target) {
  const escapedTarget = escapeHtml(target);
  res
    .status(302)
    .location(target)
    .type("html")
    .send(
      `<!doctype html><html><head><meta charset="utf-8"><title>Redirecting</title></head><body>Redirecting to <a href="${escapedTarget}">${escapedTarget}</a></body></html>`
    );
}

function requestRedirectUri(req) {
  if (config.gitlabRedirectUriConfigured) return config.gitlabRedirectUri;

  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  const protocol = forwardedProto || req.protocol;
  const host = forwardedHost || req.get("host");
  return `${protocol}://${host}/auth/gitlab/callback`;
}

function signState(sessionId, payload) {
  return crypto
    .createHmac("sha256", config.sessionSecret)
    .update(`${sessionId}.${payload}`)
    .digest("base64url");
}

function buildOAuthState(req, returnTo, redirectUri) {
  const payload = Buffer.from(
    JSON.stringify({
      n: crypto.randomBytes(16).toString("hex"),
      r: returnTo,
      u: redirectUri,
      t: Date.now()
    })
  ).toString("base64url");

  return `${payload}.${signState(req.sessionID, payload)}`;
}

function dataFromOAuthState(req, state) {
  if (typeof state !== "string") return "";
  const [payload, signature] = state.split(".");
  if (!payload || !signature) return "";

  const expected = signState(req.sessionID, payload);
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
    return "";
  }

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data?.t || Date.now() - data.t > 30 * 60 * 1000) return "";
    return {
      returnTo: safeReturnTo(data.r),
      redirectUri: typeof data.u === "string" && data.u ? data.u : ""
    };
  } catch {
    return "";
  }
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

async function exchangeOAuthCodeOnce(req, redirectUri) {
  const key = `${req.sessionID}:${req.query.code}`;
  if (!oauthCodeExchanges.has(key)) {
    const exchangePromise = exchangeCodeForToken(req.query.code, redirectUri).finally(() => {
      setTimeout(() => oauthCodeExchanges.delete(key), 30 * 1000);
    });
    oauthCodeExchanges.set(key, exchangePromise);
  }
  return oauthCodeExchanges.get(key);
}

function requireAuth(req, res, next) {
  if (!req.session.token) {
    const returnTo = safeReturnTo(req.originalUrl);
    req.session.returnTo = returnTo;
    return req.session.save((error) => {
      if (error) return next(error);
      redirectWithLink(res, `/?returnTo=${encodeURIComponent(returnTo)}`);
    });
  }
  next();
}

app.get(
  "/",
  asyncRoute(async (req, res) => {
    if (!req.session.token) {
      if (req.query.returnTo) {
        req.session.returnTo = safeReturnTo(req.query.returnTo);
        await saveSession(req);
      }
      return res.render("login", { title: "登录", returnTo: req.session.returnTo || "" });
    }

    const projects = await listProjects(req.session, req.query.search || "");
    res.render("projects", {
      title: "选择项目",
      projects,
      search: req.query.search || ""
    });
  })
);

app.get("/auth/gitlab", asyncRoute(async (req, res) => {
  if (missingConfig.length) return res.redirect("/");
  const returnTo = safeReturnTo(req.query.returnTo || req.session.returnTo || "/");
  const redirectUri = requestRedirectUri(req);
  const state = buildOAuthState(req, returnTo, redirectUri);
  req.session.oauthStates = [...(req.session.oauthStates || []).slice(-4), state];
  req.session.oauthReturnTo = {
    ...Object.fromEntries(Object.entries(req.session.oauthReturnTo || {}).slice(-4)),
    [state]: returnTo
  };
  req.session.returnTo = returnTo;
  await saveSession(req);
  redirectWithLink(res, buildAuthorizeUrl(state, redirectUri));
}));

app.get(
  "/auth/gitlab/callback",
  asyncRoute(async (req, res) => {
    const signedStateData = dataFromOAuthState(req, req.query.state);
    const states = req.session.oauthStates || [];
    const stateIndex = states.indexOf(req.query.state);

    if (!signedStateData && (!req.query.state || stateIndex < 0)) {
      if (req.session.token) return res.redirect("/");
      const error = new Error("Invalid OAuth state. 请从首页重新点击 GitLab 登录。");
      error.status = 400;
      throw error;
    }

    const returnTo = safeReturnTo(signedStateData?.returnTo || req.session.oauthReturnTo?.[req.query.state] || req.session.returnTo);
    let token;
    try {
      token = await exchangeOAuthCodeOnce(req, signedStateData?.redirectUri || requestRedirectUri(req));
    } catch (error) {
      if (error.code === "invalid_grant" && req.session.token) {
        return redirectWithLink(res, returnTo);
      }
      throw error;
    }
    req.session.token = token;
    req.session.user = await getCurrentUser(req.session);
    if (stateIndex >= 0) {
      req.session.oauthStates = states.filter((_, index) => index !== stateIndex);
    }
    if (req.session.oauthReturnTo) {
      delete req.session.oauthReturnTo[req.query.state];
    }
    delete req.session.returnTo;
    await saveSession(req);
    redirectWithLink(res, returnTo);
  })
);

app.post("/logout", (req, res) => {
  req.session.destroy(() => res.redirect("/"));
});

function projectFilters(query) {
  return {
    milestone: query.milestone || "",
    priority: query.priority || "",
    search: query.search || "",
    orderBy: query.orderBy || "iid",
    includeClosed: query.includeClosed === "1"
  };
}

async function projectPlanData(req) {
  const filters = projectFilters(req.query);
  const [project, issues, members, milestones, projectLabels] = await Promise.all([
    getProject(req.session, req.params.projectId),
    listIssues(req.session, req.params.projectId, filters),
    listProjectMembers(req.session, req.params.projectId),
    listMilestones(req.session, req.params.projectId),
    listProjectLabels(req.session, req.params.projectId)
  ]);

  const fixedLabelColumns = ["需求类型", "项目", "问题类型", "问题状态", "优先级"];
  const dynamicLabelColumns = buildLabelColumns(issues, fixedLabelColumns);
  const priorities = [...new Set(issues.map((issue) => labelValue(issue.labels, "优先级")).filter(Boolean))];
  const priorityOptions = scopedLabelValues(projectLabels, "优先级");
  const issueStatusOptions = scopedLabelValues(projectLabels, "问题状态");
  const issueStatusColors = scopedLabelColorMap(projectLabels, "问题状态");
  const headerFilters = headerFiltersFromQuery(req.query, req.session.user?.name || req.session.user?.username || "");

  return {
    project,
    issues,
    filteredIssues: applyHeaderFilters(issues, headerFilters),
    members,
    milestones,
    noMilestoneFilter: NO_MILESTONE_FILTER,
    filters,
    priorities,
    priorityOptions,
    issueStatusOptions,
    issueStatusColors,
    fixedLabelColumns,
    dynamicLabelColumns
  };
}

function queryWith(updates, req) {
  const params = new URLSearchParams(req.query);
  Object.entries(updates).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") params.delete(key);
    else params.set(key, value);
  });
  const query = params.toString();
  return query ? `?${query}` : "";
}

function projectTitleName(project) {
  if (project.name !== "汇总资料") return project.name;

  if (project.namespace?.name) return project.namespace.name;

  const namespacePrefix = String(project.name_with_namespace || "").split(" / ").slice(0, -1).pop();
  return namespacePrefix || project.name;
}

app.get(
  "/projects/:projectId/calendar",
  requireAuth,
  asyncRoute(async (req, res) => {
    const data = await projectPlanData(req);
    const requestedMonth = String(req.query.month || "");
    const month = /^\d{4}-\d{2}$/.test(requestedMonth) ? requestedMonth : new Date().toISOString().slice(0, 7);
    const calendar = buildCalendar(data.filteredIssues, month);

    res.render("calendar", {
      title: `${projectTitleName(data.project)} 开发日历`,
      ...data,
      issues: data.filteredIssues,
      calendar,
      previousMonthUrl: `/projects/${encodeURIComponent(req.params.projectId)}/calendar${queryWith({ month: calendar.previousMonth }, req)}`,
      nextMonthUrl: `/projects/${encodeURIComponent(req.params.projectId)}/calendar${queryWith({ month: calendar.nextMonth }, req)}`,
      listUrl: `/projects/${encodeURIComponent(req.params.projectId)}${queryWith({}, req)}`
    });
  })
);

app.get(
  "/projects/:projectId",
  requireAuth,
  asyncRoute(async (req, res) => {
    const data = await projectPlanData(req);

    res.render("issues", {
      title: `${projectTitleName(data.project)} 开发计划`,
      ...data,
      issues: data.issues,
      issueLabelMap,
      labelValue,
      inferPlanStart,
      secondsToDuration
    });
  })
);

app.patch(
  "/api/projects/:projectId/issues/:issueIid",
  requireAuth,
  asyncRoute(async (req, res) => {
    const { field, value } = req.body;
    const projectId = req.params.projectId;
    const issueIid = req.params.issueIid;

    if (field === "plan_start") {
      const issue = await getIssue(req.session, projectId, issueIid);
      const dueDate = value ? inferDueDate(value, issue.time_stats?.time_estimate) || value : null;
      const updated = await updateIssue(req.session, projectId, issueIid, { due_date: dueDate });
      return res.json({ ok: true, issue: updated, due_date: updated.due_date || dueDate });
    }

    if (field === "due_date") {
      const updated = await updateIssue(req.session, projectId, issueIid, { due_date: value || null });
      return res.json({
        ok: true,
        issue: updated,
        plan_start: inferPlanStart(updated.due_date, updated.time_stats?.time_estimate)
      });
    }

    if (field === "estimate_duration" || field === "estimate_hours") {
      await setTimeEstimate(req.session, projectId, issueIid, normalizeGitLabDuration(value));
      const updated = await getIssue(req.session, projectId, issueIid);
      return res.json({
        ok: true,
        issue: updated,
        plan_start: inferPlanStart(updated.due_date, updated.time_stats?.time_estimate)
      });
    }

    if (field === "assignee_id") {
      const assigneeIds = value ? [Number(value)] : [];
      const updated = await updateIssue(req.session, projectId, issueIid, { assignee_ids: assigneeIds });
      return res.json({ ok: true, issue: updated });
    }

    if (field === "milestone_id") {
      const updated = await updateIssue(req.session, projectId, issueIid, { milestone_id: value ? Number(value) : 0 });
      return res.json({ ok: true, issue: updated });
    }

    if (field === "issue_status") {
      const projectLabels = await listProjectLabels(req.session, projectId);
      const allowedValues = scopedLabelValues(projectLabels, "问题状态");
      if (value && !allowedValues.includes(value)) {
        return res.status(400).json({ ok: false, message: "请选择项目已有的问题状态标签" });
      }

      const issue = await getIssue(req.session, projectId, issueIid);
      const nextLabels = setScopedLabel(issue.labels || [], "问题状态", value);
      const updated = await updateIssue(req.session, projectId, issueIid, { labels: nextLabels.join(",") });
      const nextValue = labelValue(updated.labels || nextLabels, "问题状态");
      const labelColors = scopedLabelColorMap(projectLabels, "问题状态");
      return res.json({ ok: true, issue: updated, value: nextValue, labelColor: labelColors.get(nextValue) || null });
    }

    if (field === "priority") {
      const projectLabels = await listProjectLabels(req.session, projectId);
      const allowedValues = scopedLabelValues(projectLabels, "优先级");
      if (value && !allowedValues.includes(value)) {
        return res.status(400).json({ ok: false, message: "请选择项目已有的优先级标签" });
      }

      const issue = await getIssue(req.session, projectId, issueIid);
      const nextLabels = setScopedLabel(issue.labels || [], "优先级", value);
      const updated = await updateIssue(req.session, projectId, issueIid, { labels: nextLabels.join(",") });
      return res.json({
        ok: true,
        issue: updated,
        value: labelValue(updated.labels || nextLabels, "优先级")
      });
    }

    if (field === "boolean_label") {
      const label = String(req.body.label || "").trim();
      if (!label || splitLabel(label).kind !== "boolean") {
        return res.status(400).json({ ok: false, message: "无效的标签" });
      }
      if (!["是", "否"].includes(value)) {
        return res.status(400).json({ ok: false, message: "标签值只能是“是”或“否”" });
      }

      const projectLabels = await listProjectLabels(req.session, projectId);
      const labelExists = projectLabels.some((item) => (typeof item === "string" ? item : item?.name) === label);
      if (!labelExists) {
        return res.status(400).json({ ok: false, message: "请选择项目已有的标签" });
      }

      const issue = await getIssue(req.session, projectId, issueIid);
      const nextLabels = setBooleanLabel(issue.labels || [], label, value === "是");
      const updated = await updateIssue(req.session, projectId, issueIid, { labels: nextLabels.join(",") });
      return res.json({ ok: true, issue: updated, value });
    }

    if (field === "state_event") {
      if (!["close", "reopen"].includes(value)) {
        return res.status(400).json({ ok: false, message: "Unsupported issue state event" });
      }
      const updated = await updateIssue(req.session, projectId, issueIid, { state_event: value });
      return res.json({ ok: true, issue: updated });
    }

    res.status(400).json({ ok: false, message: "Unsupported field" });
  })
);

app.get(
  "/api/projects/:projectId/issues/:issueIid/pdf",
  requireAuth,
  asyncRoute(async (req, res) => {
    const projectId = req.params.projectId;
    const issueIid = req.params.issueIid;
    const [project, issue, notes] = await Promise.all([
      getProject(req.session, projectId),
      getIssue(req.session, projectId, issueIid),
      listIssueNotes(req.session, projectId, issueIid)
    ]);
    const html = buildIssuePdfHtml({
      issue,
      notes,
      project,
      gitlabBaseUrl: config.gitlabBaseUrl
    });
    const pdf = await generateIssuePdf({
      html,
      gitlabBaseUrl: config.gitlabBaseUrl,
      accessToken: req.session.token.access_token
    });
    const filename = issuePdfFilename(issue);
    const fallbackFilename = `issue-${issue.iid}.pdf`;

    res
      .status(200)
      .set({
        "cache-control": "private, no-store",
        "content-disposition": `attachment; filename="${fallbackFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "content-type": "application/pdf"
      })
      .send(Buffer.from(pdf));
  })
);

app.use((error, req, res, next) => {
  console.error(error);
  if (error.code === "SESSION_EXPIRED") {
    req.session.token = null;
    req.session.user = null;
    req.session.returnTo = safeReturnTo(req.originalUrl);

    return req.session.save((saveError) => {
      if (saveError) return next(saveError);
      if (req.path.startsWith("/api/")) {
        return res.status(401).json({
          ok: false,
          code: "SESSION_EXPIRED",
          message: "登录已过期，请重新登录"
        });
      }
      redirectWithLink(res, `/?returnTo=${encodeURIComponent(req.session.returnTo)}`);
    });
  }

  if (req.path.startsWith("/api/")) {
    return res.status(error.status || 500).json({ ok: false, message: error.message || "Server error" });
  }
  res.status(error.status || 500).render("error", {
    title: "出错了",
    error
  });
});

app.listen(config.port, () => {
  console.log(`GitLab issues plan manager running at http://localhost:${config.port}`);
});
