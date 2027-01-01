# DeepSeek 侧边栏助手

开源、无需登录的 Chrome / Edge 侧边栏 AI 助手。使用你自己的 DeepSeek API Key，在浏览器原生侧边栏或页面浮窗中与 DeepSeek 对话，并让模型按需读取当前网页内容。

本项目不是 DeepSeek 官方产品，仅作为使用 DeepSeek API 的开源客户端。

## 功能特性

- **两种显示形态**：Chrome / Edge 原生侧边栏，或页面内浮动窗口（可拖动、缩放、最大化并记住位置和尺寸）
- **自带 API Key**：无需注册账号或自建后端，模型固定为 `deepseek-flash`，通过 DeepSeek 的 Anthropic 兼容 Messages API 进行 SSE 流式对话
- **对话能力**：多轮对话、可折叠的深度思考过程、联网搜索、阅读链接、引用来源、停止生成与失败重试
- **页面工具**：模型可按需调用 `get_current_page_content` 分页读取当前标签页正文，或通过 `search_current_page` 在页内按关键词搜索；本地工具调用最多 10 轮
- **划词工具条**：选中文本后可进行解读、翻译、引用和复制；翻译结果以卡片形式就地流式展示，可选代码直译与上下文参考
- **截图提问**：截取当前标签页可见区域并上传至 DeepSeek Files API 后随消息发送，截图前会自动隐藏扩展自身的页面内界面
- **本地历史**：对话历史保存在本机 IndexedDB，支持切换、删除、清空，以及导出单条会话 Markdown 或全部历史 JSON
- **独立设置页**：管理 API Key、连接测试、显示形态、页面访问权限、截图权限、翻译设置和历史管理
- **快捷键**：`Ctrl/Cmd + Shift + K` 按当前显示形态打开侧边栏或切换浮窗，可在浏览器扩展快捷键页修改

## 技术栈

- [WXT](https://wxt.dev/) + React 18 + TypeScript
- Zustand（界面状态）、`idb`（IndexedDB）
- `@mozilla/readability`（页面正文提取）
- `react-markdown` + `remark-gfm`（Markdown 渲染）
- Vitest + happy-dom（单元测试）

## 安装（开发版）

环境要求：Node.js 20+、npm，推荐 Chrome / Edge 116+。

```sh
npm install
npm run build
```

构建产物位于 `output/chrome-mv3/`。在浏览器中打开 `chrome://extensions` 或 `edge://extensions`：

1. 开启“开发者模式”；
2. 点击“加载已解压的扩展程序”，选择 `output/chrome-mv3/` 目录；
3. 点击工具栏中的扩展图标打开侧边栏；
4. 首次使用时按引导进入设置页，填写 DeepSeek API Key 并测试连接。

## 开发

```sh
npm run dev        # WXT 开发模式
npm run compile    # TypeScript 类型检查
npm run test       # 运行单元测试
npm run build      # 构建扩展
npm run zip        # 生成商店上传 ZIP
```

## 项目结构

```text
src/
├── entrypoints/
│   ├── background.ts      # 后台 service worker 入口：生命周期与消息监听
│   ├── sidepanel/         # 原生侧边栏页面
│   ├── options/           # 独立设置页
│   └── content/           # 注入页面的划词工具条、浮窗与页面提取
├── background/            # RPC 路由、流式对话与工具循环、翻译、截图上传等
├── core/
│   ├── deepseek/          # 请求构造、SSE 解析、流式累积、客户端
│   ├── page.ts            # 页面提示词、分页读取与页内搜索
│   ├── pageAccess.ts      # 可选页面访问权限与动态内容脚本注册
│   ├── settings.ts        # 本地设置（串行写入）
│   ├── db.ts              # IndexedDB 会话存储
│   ├── rpc.ts             # 消息通信封装
│   └── types.ts           # 公共类型
├── lib/                   # 页面提取、选区上下文、浮窗几何、URL/剪贴板等工具函数
├── components/            # React UI 组件
├── ui/store/              # 侧边栏状态管理（按对话/设置/附件等动作拆分）
└── styles/                # 样式
```

客户端请求、设置读写和对话历史存储都在 background 中完成。`chrome.storage.local` 仅允许可信扩展上下文（后台与扩展页面）访问，content script 通过 RPC 读取不含密钥的界面状态，接触不到 API Key。

## 权限与隐私

- **必需权限**：`sidePanel`、`storage`、`unlimitedStorage`、`activeTab`、`scripting`，以及 `https://api.deepseek.com/*`
- **可选权限**：
  - `http://*/*`、`https://*/*`：用于页面读取、划词工具条、浮窗和悬浮图标。未授权时不会向任何网页注入脚本；授权后由 background 动态注册页面脚本，并尝试为已打开的普通网页立即注入。也支持在浏览器站点访问设置中仅授权特定站点
  - `<all_urls>`：截图权限。授予后同时覆盖 http/https 页面访问。在原生侧边栏中首次点击截图会弹出授权；浮窗运行在页面脚本环境中，无法直接申请权限，会自动打开设置页完成授权
- API Key 保存在本机 `chrome.storage.local`（仅扩展页面与后台可读），不会发送到 `https://api.deepseek.com` 以外的服务器
- 对话历史仅保存在本机 IndexedDB，不包含遥测、账号系统或自建后端
- 截图会先上传至 DeepSeek Files API，再以文件引用随消息发送

更详细的说明见 [docs/PRIVACY.md](docs/PRIVACY.md)。

## 测试

```sh
npm run test
```

测试覆盖 SSE 解析与提前取消、请求构造与流式累积、DeepSeek 客户端错误处理、页面提取与搜索、选区上下文、历史导出、浮窗几何、动态页面脚本注册与权限撤销、设置写入串行化、会话增量补丁/快照与断线恢复、消息 ID 降级、URL 安全处理等模块。

## 已知限制

- 页面内功能（页面读取、划词、浮窗、悬浮图标）需要页面访问权限，且仅支持普通 `http/https` 页面；浏览器内置页面不可注入。扩展重载或首次授权前已打开的页面可能需要刷新一次才能使用
- 部分第三方 Chromium 浏览器对 `captureVisibleTab` 支持不完整，截图可能超时失败
- 受 DeepSeek API 限制，关闭“深度思考”且开启“智能搜索”时，本地页面工具不会声明
- 单次页面读取最多返回 40000 字符，长页面需分页读取；页内搜索为关键词匹配

## 文档

- [需求与框架设计](docs/需求与框架设计.md)
- [隐私说明](docs/PRIVACY.md)
- [变更记录](CHANGELOG.md)

## 开源许可

- 本项目采用 [MIT](LICENSE) 许可
- UI 视觉风格与部分设计 token 参考了官方 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)（MIT），详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
