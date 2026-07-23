import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import {
  buildIssuePdfHtml,
  closeIssuePdfBrowser,
  generateIssuePdf,
  issuePdfFilename
} from "../src/issue-pdf.js";

const issue = {
  iid: 17,
  title: '导出 "特殊字符" / PDF',
  state: "opened",
  web_url: "https://gitlab.example.com/group/project/-/issues/17",
  description: `
<script>alert("unsafe")</script>

![项目图片](/uploads/0123456789abcdef0123456789abcdef/image.png)

![外部图片](https://outside.example.com/image.png)

[汇总文件](/uploads/23af986eed2f8933993f1ffcfb6028f4/00汇总文件-20260706.xlsx)

支持 Emoji：👍 🚀 ✅
  `,
  author: { name: "创建人" },
  assignees: [],
  labels: []
};

test("issuePdfFilename removes invalid filename characters", () => {
  assert.equal(issuePdfFilename(issue), '#17-导出 -特殊字符- - PDF.pdf');
});

test("buildIssuePdfHtml sanitizes markdown and restricts embedded images to GitLab", () => {
  const html = buildIssuePdfHtml({
    issue,
    notes: [{
      body: "**已验证**",
      author: { name: "评论人" },
      created_at: "2026-07-23T08:00:00Z",
      system: false
    }],
    project: {
      name_with_namespace: "团队 / 项目",
      web_url: "https://gitlab.example.com/group/project"
    },
    gitlabBaseUrl: "https://gitlab.example.com",
    exportedAt: new Date("2026-07-23T09:00:00Z")
  });

  assert.doesNotMatch(html, /<script>/i);
  assert.match(html, /&lt;script&gt;alert\("unsafe"\)&lt;\/script&gt;/);
  assert.match(html, /<img src="https:\/\/gitlab\.example\.com\/group\/project\/uploads\/0123456789abcdef0123456789abcdef\/image\.png"/);
  assert.doesNotMatch(html, /<img src="https:\/\/outside\.example\.com/);
  assert.match(html, /\[外部图片：外部图片\]/);
  assert.match(
    html,
    /href="https:\/\/gitlab\.example\.com\/group\/project\/uploads\/23af986eed2f8933993f1ffcfb6028f4\/00%E6%B1%87%E6%80%BB%E6%96%87%E4%BB%B6-20260706\.xlsx"/
  );
  assert.match(html, /<strong>已验证<\/strong>/);
  assert.match(html, /支持 Emoji：👍 🚀 ✅/);
  assert.match(html, /"Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji"/);
});

test("generateIssuePdf renders authenticated GitLab images into an A4 PDF", async (context) => {
  let receivedAuthorization = "";
  const assetServer = http.createServer((req, res) => {
    receivedAuthorization = req.headers.authorization || "";
    res.setHeader("content-type", "image/svg+xml");
    res.end('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><rect width="320" height="120" fill="#7c3aed"/></svg>');
  });
  await new Promise((resolve) => assetServer.listen(0, "127.0.0.1", resolve));
  context.after(async () => {
    await closeIssuePdfBrowser();
    await new Promise((resolve) => assetServer.close(resolve));
  });

  const address = assetServer.address();
  const gitlabBaseUrl = `http://127.0.0.1:${address.port}`;
  const renderIssue = {
    ...issue,
    web_url: `${gitlabBaseUrl}/group/project/-/issues/17`,
    description: "![受保护图片](/uploads/image.svg)"
  };
  const html = buildIssuePdfHtml({
    issue: renderIssue,
    notes: [],
    project: { name: "PDF 测试项目" },
    gitlabBaseUrl
  });
  const pdf = await generateIssuePdf({
    html,
    gitlabBaseUrl,
    accessToken: "oauth-test-token"
  });
  const pdfBuffer = Buffer.from(pdf);

  assert.equal(pdfBuffer.subarray(0, 4).toString(), "%PDF");
  assert.ok(pdfBuffer.length > 10_000);
  assert.equal(receivedAuthorization, "Bearer oauth-test-token");
});
