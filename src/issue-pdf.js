import MarkdownIt from "markdown-it";
import markdownItTaskLists from "markdown-it-task-lists";
import puppeteer from "puppeteer";
import sanitizeHtml from "sanitize-html";

let pdfBrowserPromise;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function inferredProjectWebUrl(issueUrl) {
  try {
    const url = new URL(issueUrl);
    url.pathname = url.pathname.replace(/\/-\/issues\/[^/]+\/?$/, "");
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function absoluteHttpUrl(value, baseUrl, projectWebUrl) {
  try {
    if (String(value).startsWith("/uploads/") && projectWebUrl) {
      return new URL(`${projectWebUrl.replace(/\/$/, "")}${value}`).toString();
    }
    const url = new URL(value, baseUrl);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : "";
  } catch {
    return "";
  }
}

function markdownRenderer(baseUrl, projectWebUrl, gitlabOrigin) {
  const markdown = new MarkdownIt({
    breaks: true,
    html: false,
    linkify: true,
    typographer: false
  });
  markdown.use(markdownItTaskLists, { enabled: true, label: true });

  const defaultLinkOpen = markdown.renderer.rules.link_open
    || ((tokens, index, options, env, renderer) => renderer.renderToken(tokens, index, options));

  markdown.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
    const hrefIndex = tokens[index].attrIndex("href");
    if (hrefIndex >= 0) {
      const absolute = absoluteHttpUrl(tokens[index].attrs[hrefIndex][1], baseUrl, projectWebUrl);
      if (absolute) tokens[index].attrs[hrefIndex][1] = absolute;
      else tokens[index].attrs.splice(hrefIndex, 1);
    }
    tokens[index].attrSet("rel", "noreferrer");
    return defaultLinkOpen(tokens, index, options, env, renderer);
  };

  markdown.renderer.rules.image = (tokens, index) => {
    const token = tokens[index];
    const src = absoluteHttpUrl(token.attrGet("src"), baseUrl, projectWebUrl);
    const alt = token.content || token.attrGet("alt") || "图片";
    if (!src) return `<span class="image-unavailable">[无法识别的图片：${escapeHtml(alt)}]</span>`;

    const url = new URL(src);
    if (url.origin !== gitlabOrigin) {
      return `<a class="external-image-link" href="${escapeHtml(src)}">[外部图片：${escapeHtml(alt)}]</a>`;
    }

    return `<figure><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"><figcaption>${escapeHtml(alt)}</figcaption></figure>`;
  };

  return markdown;
}

function renderMarkdown(markdown, value) {
  if (!String(value || "").trim()) return '<p class="empty-content">暂无内容</p>';

  return sanitizeHtml(markdown.render(String(value)), {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      "img",
      "figure",
      "figcaption",
      "input",
      "del"
    ],
    allowedAttributes: {
      a: ["href", "rel", "class"],
      img: ["src", "alt"],
      input: ["type", "checked", "disabled"],
      ol: ["start"],
      code: ["class"],
      span: ["class"],
      ul: ["class"],
      li: ["class"]
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: {
      img: ["http", "https"]
    }
  });
}

function formatDate(value) {
  if (!value) return "无";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function metadataItem(label, value) {
  return `
    <div class="metadata-item">
      <div class="metadata-label">${escapeHtml(label)}</div>
      <div class="metadata-value">${escapeHtml(value || "无")}</div>
    </div>
  `;
}

function issueStateLabel(state) {
  return state === "closed" ? "已关闭" : "开启中";
}

export function issuePdfFilename(issue) {
  const safeTitle = String(issue.title || "Issue")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "Issue";
  return `#${issue.iid}-${safeTitle}.pdf`;
}

export function buildIssuePdfHtml({ issue, notes, project, gitlabBaseUrl, exportedAt = new Date() }) {
  const gitlabOrigin = new URL(gitlabBaseUrl).origin;
  const issueUrl = issue.web_url || "";
  const projectWebUrl = project.web_url || inferredProjectWebUrl(issueUrl);
  const markdown = markdownRenderer(issueUrl || projectWebUrl || gitlabBaseUrl, projectWebUrl, gitlabOrigin);
  const description = renderMarkdown(markdown, issue.description);
  const comments = notes.map((note, index) => `
    <article class="comment">
      <header class="comment-header">
        <div>
          <span class="comment-index">#${index + 1}</span>
          <strong>${escapeHtml(note.author?.name || note.author?.username || "未知用户")}</strong>
          ${note.internal ? '<span class="internal-badge">内部评论</span>' : ""}
        </div>
        <time>${escapeHtml(formatDate(note.created_at))}</time>
      </header>
      <div class="markdown">${renderMarkdown(markdown, note.body)}</div>
    </article>
  `).join("");

  const labels = (issue.labels || []).join("、") || "无";
  const assignees = (issue.assignees || []).map((assignee) => assignee.name).join("、") || "未分配";
  const projectName = project.name_with_namespace || project.name || "GitLab 项目";

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <title>#${escapeHtml(issue.iid)} ${escapeHtml(issue.title)}</title>
    <base href="${escapeHtml(issueUrl || gitlabBaseUrl)}">
    <style>
      @page { size: A4; margin: 18mm 16mm 20mm; }
      * { box-sizing: border-box; }
      html { font-family: "Noto Sans CJK SC", "Microsoft YaHei", "PingFang SC", "Heiti SC", "Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif; color: #1f2937; }
      body { margin: 0; font-size: 12px; line-height: 1.65; }
      a { color: #1d4ed8; text-decoration: none; overflow-wrap: anywhere; }
      .document-header { padding-bottom: 18px; border-bottom: 2px solid #6d28d9; }
      .project-name { margin-bottom: 7px; color: #6d28d9; font-size: 12px; font-weight: 700; letter-spacing: .03em; }
      h1 { margin: 0; color: #111827; font-size: 24px; line-height: 1.35; overflow-wrap: anywhere; }
      .issue-number { margin-right: 8px; color: #6b7280; }
      .state-badge, .internal-badge { display: inline-block; border-radius: 999px; font-weight: 700; }
      .state-badge { margin-top: 12px; padding: 3px 9px; color: ${issue.state === "closed" ? "#9f1239" : "#166534"}; background: ${issue.state === "closed" ? "#ffe4e6" : "#dcfce7"}; }
      .issue-link { display: block; margin-top: 8px; font-size: 10px; }
      .metadata-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; margin: 18px 0 22px; border: 1px solid #dbe1ea; border-radius: 8px; overflow: hidden; }
      .metadata-item { display: grid; grid-template-columns: 88px minmax(0, 1fr); min-height: 38px; border-bottom: 1px solid #e5e7eb; }
      .metadata-item:nth-child(odd) { border-right: 1px solid #e5e7eb; }
      .metadata-item:nth-last-child(-n+2) { border-bottom: 0; }
      .metadata-label { padding: 9px 10px; color: #64748b; background: #f8fafc; font-weight: 700; }
      .metadata-value { padding: 9px 10px; overflow-wrap: anywhere; }
      section { margin-top: 24px; }
      h2 { margin: 0 0 12px; padding-bottom: 7px; border-bottom: 1px solid #dbe1ea; color: #111827; font-size: 17px; }
      .section-count { color: #64748b; font-size: 11px; font-weight: 500; }
      .markdown { overflow-wrap: anywhere; }
      .markdown > :first-child { margin-top: 0; }
      .markdown > :last-child { margin-bottom: 0; }
      .markdown h1, .markdown h2, .markdown h3, .markdown h4 { margin: 16px 0 7px; padding: 0; border: 0; color: #111827; line-height: 1.4; }
      .markdown h1 { font-size: 18px; }
      .markdown h2 { font-size: 16px; }
      .markdown h3 { font-size: 14px; }
      .markdown h4 { font-size: 12px; }
      .markdown p { margin: 8px 0; }
      .markdown ul, .markdown ol { margin: 8px 0; padding-left: 24px; }
      .markdown li { margin: 3px 0; }
      .markdown .task-list-item { list-style: none; margin-left: -18px; }
      .markdown input[type="checkbox"] { margin: 0 6px 0 0; vertical-align: -1px; accent-color: #6d28d9; }
      .markdown blockquote { margin: 10px 0; padding: 7px 12px; border-left: 3px solid #a78bfa; color: #475569; background: #f8fafc; }
      .markdown code { padding: 1px 4px; border-radius: 4px; color: #9f1239; background: #f1f5f9; font-family: "SFMono-Regular", Consolas, monospace; font-size: 10px; }
      .markdown pre { margin: 10px 0; padding: 11px 12px; border-radius: 6px; color: #e2e8f0; background: #1e293b; white-space: pre-wrap; overflow-wrap: anywhere; page-break-inside: auto; }
      .markdown pre code { padding: 0; color: inherit; background: transparent; }
      .markdown table { width: 100%; margin: 10px 0; border-collapse: collapse; font-size: 10px; }
      .markdown th, .markdown td { padding: 6px 8px; border: 1px solid #cbd5e1; text-align: left; vertical-align: top; }
      .markdown th { background: #f1f5f9; }
      .markdown figure { margin: 12px 0; text-align: center; page-break-inside: avoid; }
      .markdown img { display: block; max-width: 100%; max-height: 620px; margin: 0 auto; object-fit: contain; }
      .markdown figcaption { margin-top: 4px; color: #64748b; font-size: 9px; }
      .empty-content, .image-unavailable, .external-image-link { color: #64748b; font-style: italic; }
      .comment { margin: 0 0 14px; padding: 12px 14px; border: 1px solid #dbe1ea; border-radius: 8px; page-break-inside: avoid; }
      .comment-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 9px; padding-bottom: 7px; border-bottom: 1px solid #edf0f4; }
      .comment-index { margin-right: 7px; color: #6d28d9; font-weight: 700; }
      .comment-header time { flex: 0 0 auto; color: #64748b; font-size: 10px; }
      .internal-badge { margin-left: 6px; padding: 1px 6px; color: #92400e; background: #fef3c7; font-size: 9px; }
      .document-footer { margin-top: 28px; padding-top: 10px; border-top: 1px solid #dbe1ea; color: #64748b; font-size: 9px; }
    </style>
  </head>
  <body>
    <header class="document-header">
      <div class="project-name">${escapeHtml(projectName)}</div>
      <h1><span class="issue-number">#${escapeHtml(issue.iid)}</span>${escapeHtml(issue.title)}</h1>
      <span class="state-badge">${escapeHtml(issueStateLabel(issue.state))}</span>
      ${issueUrl ? `<a class="issue-link" href="${escapeHtml(issueUrl)}">${escapeHtml(issueUrl)}</a>` : ""}
    </header>

    <div class="metadata-grid">
      ${metadataItem("创建人", issue.author?.name || issue.author?.username)}
      ${metadataItem("负责人", assignees)}
      ${metadataItem("里程碑", issue.milestone?.title)}
      ${metadataItem("截止日期", issue.due_date)}
      ${metadataItem("创建时间", formatDate(issue.created_at))}
      ${metadataItem("更新时间", formatDate(issue.updated_at))}
      ${metadataItem("预估工时", issue.time_stats?.human_time_estimate || "无")}
      ${metadataItem("标签", labels)}
    </div>

    <section>
      <h2>Issue 内容</h2>
      <div class="markdown">${description}</div>
    </section>

    <section>
      <h2>评论 <span class="section-count">${notes.length} 条</span></h2>
      ${comments || '<p class="empty-content">暂无用户评论</p>'}
    </section>

    <footer class="document-footer">
      导出时间：${escapeHtml(formatDate(exportedAt))} · 系统生成内容已排除
    </footer>
  </body>
</html>`;
}

async function pdfBrowser() {
  if (!pdfBrowserPromise) {
    pdfBrowserPromise = puppeteer.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"]
    });
    pdfBrowserPromise
      .then((browser) => browser.on("disconnected", () => {
        pdfBrowserPromise = undefined;
      }))
      .catch(() => {
        pdfBrowserPromise = undefined;
      });
  }
  return pdfBrowserPromise;
}

export async function closeIssuePdfBrowser() {
  const browserPromise = pdfBrowserPromise;
  pdfBrowserPromise = undefined;
  if (!browserPromise) return;

  try {
    const browser = await browserPromise;
    await browser.close();
  } catch {
    // The browser may already be disconnected during process shutdown.
  }
}

export async function generateIssuePdf({ html, gitlabBaseUrl, accessToken }) {
  const browser = await pdfBrowser();
  const page = await browser.newPage();
  const gitlabOrigin = new URL(gitlabBaseUrl).origin;

  try {
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const requestUrl = request.url();
      if (requestUrl === "about:blank" || requestUrl.startsWith("data:")) {
        request.continue().catch(() => {});
        return;
      }

      let url;
      try {
        url = new URL(requestUrl);
      } catch {
        request.abort().catch(() => {});
        return;
      }

      if (url.origin !== gitlabOrigin) {
        request.abort().catch(() => {});
        return;
      }

      request.continue({
        headers: {
          ...request.headers(),
          authorization: `Bearer ${accessToken}`
        }
      }).catch(() => {});
    });

    await page.setContent(html, {
      waitUntil: "domcontentloaded",
      timeout: 30_000
    });
    await page.evaluate(async () => {
      const images = [...document.images];
      await Promise.all(images.map((image) => {
        if (image.complete) return Promise.resolve();
        return new Promise((resolve) => {
          const done = () => resolve();
          image.addEventListener("load", done, { once: true });
          image.addEventListener("error", done, { once: true });
          setTimeout(done, 10_000);
        });
      }));
      images.forEach((image) => {
        if (image.naturalWidth > 0) return;
        const replacement = document.createElement("span");
        replacement.className = "image-unavailable";
        replacement.textContent = `[图片加载失败：${image.alt || "未命名图片"}]`;
        image.closest("figure")?.replaceWith(replacement);
      });
    });

    return await page.pdf({
      displayHeaderFooter: true,
      footerTemplate: `
        <div style="width:100%;padding:0 16mm;color:#94a3b8;font:9px sans-serif;text-align:right;">
          第 <span class="pageNumber"></span> / <span class="totalPages"></span> 页
        </div>
      `,
      format: "A4",
      headerTemplate: "<div></div>",
      margin: {
        top: "18mm",
        right: "16mm",
        bottom: "20mm",
        left: "16mm"
      },
      printBackground: true
    });
  } finally {
    await page.close();
  }
}
