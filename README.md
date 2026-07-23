# GitLab Issues 开发计划管理工具

一个基于 Node.js + Express 的 GitLab 私服开发计划管理工具。用户通过 GitLab OAuth2 登录，选择项目后查看、筛选和维护 issues 开发计划。

## 功能

- GitLab OAuth2 登录
- 选择 GitLab 项目
- 按里程碑、优先级、issues 标题筛选
- 按 issues 编号或截止日期排序
- 将标签自动展开为表格列：
  - `XXX：yyy` 显示为表头 `XXX`，单元格为 `yyy`
  - `xxx` 显示为表头 `xxx`，单元格为 `是` 或空白
- 根据截止日期和预估工时反推计划开始日期
- 在列表中直接设置计划开始日期、截止日期、预估工时、负责人
- 点击 issues 号码跳转到 GitLab issues 详情页
- 在 issues 标题右键导出包含正文和用户评论的 PDF
- 不使用业务数据库

## 运行

需要 Node.js 18 或更高版本。

```bash
cp .env.example .env
npm install
npm run dev
```

然后打开 [http://localhost:3000](http://localhost:3000)。

首次安装会由 Puppeteer 下载用于生成 PDF 的 Chrome for Testing。Linux 如果缺少 Chrome
运行所需的系统库，可执行：

```bash
npx puppeteer browsers install chrome --install-deps
```

PDF 中的 Emoji 依赖系统 Emoji 字体。服务器需要安装对应字体并刷新字体缓存：

```bash
# AlmaLinux / RHEL / CentOS
sudo dnf install -y google-noto-color-emoji-fonts
sudo fc-cache -f

# Debian / Ubuntu
sudo apt-get install -y fonts-noto-color-emoji
sudo fc-cache -f
```

## Linux 后台启动和停止

```bash
npm ci
cp .env.example .env
npm run service:start
npm run service:stop
```

默认 PID 文件在 `run/app.pid`，日志文件在 `logs/app.log`。可以通过环境变量覆盖：

```bash
PID_FILE=/var/run/gitlab-plan.pid LOG_FILE=/var/log/gitlab-plan.log npm run service:start
```

## GitLab OAuth 配置

在 GitLab 管理界面创建 OAuth Application：

- Redirect URI: `http://localhost:3000/auth/gitlab/callback`
- Scopes: `read_user api`

把 Client ID 和 Secret 写入 `.env`。

## 数据保存说明

工具自身不保存数据库。字段更新会写回 GitLab：

- 截止日期：写入 issue `due_date`
- 预估工时：写入 GitLab time tracking estimate
- 负责人：写入 issue assignee

计划开始日期不会写入 GitLab 标签。页面会根据 `截止日期 - 预估工时` 自动反推展示，并在计算时跳过中国法定节假日和休息日；如果用户修改计划开始日期，系统会根据预估工时正推新的计划完成日期，并写入 GitLab `due_date`。

GitLab OAuth `access_token` 过期时，服务端会使用 `refresh_token` 自动刷新并重试原请求；如果刷新失败，用户会被带回登录页并保留原访问地址。
