import dotenv from "dotenv";

dotenv.config();

export const config = {
  port: Number(process.env.PORT || 3000),
  sessionSecret: process.env.SESSION_SECRET || "dev-only-change-me",
  gitlabBaseUrl: (process.env.GITLAB_BASE_URL || "").replace(/\/$/, ""),
  gitlabClientId: process.env.GITLAB_CLIENT_ID || "",
  gitlabClientSecret: process.env.GITLAB_CLIENT_SECRET || "",
  gitlabRedirectUri: process.env.GITLAB_REDIRECT_URI || "http://localhost:3000/auth/gitlab/callback",
  gitlabRedirectUriConfigured: Boolean(process.env.GITLAB_REDIRECT_URI),
  redisUrl: process.env.REDIS_URL || ""
};

export function assertConfig() {
  const missing = [];
  if (!config.gitlabBaseUrl) missing.push("GITLAB_BASE_URL");
  if (!config.gitlabClientId) missing.push("GITLAB_CLIENT_ID");
  if (!config.gitlabClientSecret) missing.push("GITLAB_CLIENT_SECRET");

  return missing;
}
