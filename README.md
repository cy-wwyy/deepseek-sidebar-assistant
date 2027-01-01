# DeepSeek 侧边栏助手

开源、无需登录的 Chrome / Edge 侧边栏 AI 助手。使用你自己的 **DeepSeek API Key**，在浏览器原生侧边栏中对话，支持深度思考、联网搜索、阅读链接、引用来源，以及由模型主动调用工具读取当前页面内容和页内搜索。

> 当前版本：**v1.1.27 · 首个功能冻结稳定版**  
> 版本策略：v1.1.27 起进入功能冻结；后续优先修复缺陷与兼容问题，新功能需另行评估版本。  
> 项目定位：DeepSeek 专属，不接第三方模型。

## 版本与发布

- 当前稳定基线：**v1.1.27**（2027-01-01，功能冻结）
- 发布包：`output/deepseek-sidebar-assistant-1.1.27-chrome.zip`
- 加载目录：`output/chrome-mv3/`
- 变更记录：[CHANGELOG.md](CHANGELOG.md)

## 当前功能（v1 稳定基线）

- Chrome / Edge 原生 Side Panel（Manifest V3）
- 使用自己的 DeepSeek API Key，不需要账号、后端或云同步
- 模型：`deepseek-flash`
- 协议：DeepSeek Anthropic 兼容 Messages API（SSE 流式）
- 深度思考开关 + 可折叠思考过程
- 联网搜索（`deepseek_web_search`）与阅读链接（`deepseek_read_url`）
- 模型主动读取当前页面（本地工具 `get_current_page_content`）：由扩展读取当前标签页正文并作为工具结果回传给模型，而不是每次发送都自动附带整页
- 搜索/阅读工具结果呈现与引用来源列表
- 本地对话历史（IndexedDB，可查看、删除、新建、切换）
- 独立设置页（API Key、连接测试、显示形态、划词翻译、默认开关、历史管理等）
- 侧边栏与浮窗右上角的设置按钮直接打开独立设置页，不在面板内弹出设置层；设置修改后各形态自动刷新公开设置状态
- 在设置页内填写/更换/清除 API Key，侧边栏仍不会接触密钥
- **页面正文读取**：Readability 提取当前页正文，失败回退 innerText；默认每次读取 40000 字符，可通过 offset/limit 分页
- **输入框与对话界面**：输入框固定在内容区底部，采用千问式极简布局（仅文本输入、截图图标、发送按钮）；输入框宽度与消息内容列对齐，发送按钮缩小一号；空输入时保持单行高度，宽度变化时自动重新计算高度；已移除“今天有什么可以帮到你？”欢迎语和底部“内容由 AI 生成，请仔细甄别”提示
- **整体紧凑度**：侧边栏标题、消息正文、气泡、输入文字、会话列表和常用图标在 v1.1.12 基础上再调小一档；输入框宽度、发送按钮直径与整体布局保持原有尺寸
- **消息列对齐**：消息内容左右视觉留白统一为 15px（右侧为 9–10px 内边距 + 细滚动条）；底部输入框与消息内容列同宽
- **消息排版（已固化）**：正文行高 20px、段落间距 6px、列表项间距 2px、标题上下间距 8px；设置页不再显示调参表单
- **思考内容**：使用 12px / 18px 的辅助字号，与“已思考”标题文字左对齐；正文开始显示后自动折叠，之后仍可手动展开查看。若思考块已完成但模型没有返回可显示的思考文本，展开后显示“本次未返回可显示的思考内容”，不再显示“思考中…”
- **引用预览**：划词“引用”不把引文塞进输入框草稿，而是在输入框顶部显示一行可移除的引用预览；发送后引用自动清除
- **解读与引用消息**：用户消息气泡下方显示独立引用块，带引号图标和可展开/收起的 chevron；长引用默认两行截断，点击可展开全文
- **当前页 / 总结入口**：输入框的“当前页”开关与侧边栏“总结本页”按钮不提供；页面正文改由模型按需调用 `get_current_page_content` 读取
- **输入框聚焦**：点击输入框不再出现蓝色外框，仅保留输入容器的细微边框/阴影反馈
- **设置图标**：更换为标准的线性齿轮图标（Feather Icons，MIT，已在 THIRD_PARTY_NOTICES 中署名）
- **深度思考 / 智能搜索**：统一在独立设置页的“对话功能”中配置；输入框下方不再显示快捷按钮
- **划词工具条**：选中文字后显示“解读 / 翻译 / 引用 / 复制”；点击任一选项后工具条立即收起
- **划词翻译**：点击“翻译”后选项工具条收起，译文卡片直接显示在选区下方，不打开侧边栏或浮窗，也不写入对话历史；译文流式显示，首个片段到达即开始呈现，不必等待整段生成完成；支持复制与重试
- **代码直译**：设置中可开关。开启后，选中的代码、命令或配置会逐句说明它实际做什么（“代码直译”），关闭后只做普通翻译并保持代码原样
- **上下文参考**：设置中可开关并调整每侧字符数（100–3000，默认 800）。翻译请求会附带选区前后的页面文字作为语境参考，但模型只输出选中内容的译文或直译；关闭后只发送选中内容
- **待处理选区**：点击划词按钮时通过用户手势打开原生侧边栏，自动带入引用；解读直接发送，引用进入输入框顶部预览；生成中会排队
- **清空上下文**：当前会话存在时，输入框操作区显示清空按钮；确认后删除当前对话及其历史记录，并清空草稿、引用和截图，回到空白新对话。其他历史会话不受影响；原有“开启新对话”逻辑不变
- **翻译目标语言**：设置中可修改（默认简体中文；默认英译中）
- **显示形态**：设置中切换「原生侧边栏 / 页面浮窗」；不提供面板内快捷切换
- **浮窗最大化**：浮窗标题栏新增最大化按钮；点击后切换为右侧全高的贴边侧栏（无圆角、无外部间距），再次点击恢复原来的浮窗位置和尺寸；最大化时默认宽 360px，可拖动左边缘调宽并记住
- **滚动隔离**：页面内浮窗的滚动只在自身容器内生效，滚到顶部或底部时不会把滚动继续传给后面的网页
- **消息滚动跟随**：流式输出默认跟随最新内容；用户用滚轮/触摸/拖动滚动条向上阅读时立即暂停跟随，底部显示“继续跟随”（生成中）或“回到底部”（已完成）；回到底部或点击按钮后恢复。选中消息文字时也会暂停，发送新消息或切换会话时恢复跟随
- **页面浮窗**：Shadow DOM 内渲染；默认收起为右侧悬浮图标，点击图标展开；拖动标题栏移动；拖动四边或四角调整宽高；自动记住位置与尺寸；关闭后图标恢复
- **页面悬浮图标**：使用裁掉透明留白的项目扩展图标（40px 图标 + 48px 点击区域，无外圈/阴影），位于页面右侧垂直居中，可上下拖动；点击展开浮窗；设置中可关闭
- **扩展更新提示**：扩展重新加载/更新后，已打开网页中的旧页面脚本会失效；翻译等操作现在会明确提示“扩展已更新或重新加载，请刷新当前网页后重试”，而不是直接显示英文的 `Extension context invalidated`
- **截图提问**：抓取当前标签页可见区域，浮窗模式截图前隐藏自身 UI，经 Files API 上传后发给模型；首次使用会申请一次 `<all_urls>` 截图权限
- **本地页面读取工具**：模型在需要当前网页内容时调用 `get_current_page_content`；扩展在 background 读取当前标签页，用 Readability 提取正文（失败回退 innerText）。默认每次读取 40000 字符，支持 `offset` / `limit` 分页，工具结果会告诉模型总字符数、当前范围和下一次的 offset，从而可以继续读取完整页面。只需要当前对话或不需要页面内容时不会读取页面。受 DeepSeek API 限制，关闭“深度思考”且开启“智能搜索”时该工具不会声明，模型会说明需要开启深度思考或关闭智能搜索
- **页内搜索工具**：`search_current_page` 在当前页完整正文中按关键词搜索，只返回匹配的段落及其 offset/长度，不返回整页；支持多个关键词、引号短语、按命中词数排序，最多返回 10 段（默认 5 段）。长段落会在匹配位置附近截取最多 4000 字符，并提示可用 `get_current_page_content` 读取完整段落
- **截图权限**：Chrome 的 `captureVisibleTab` 只接受 `<all_urls>` 或由用户手势授予的 `activeTab`，侧边栏按钮不会授予 `activeTab`；首次点击截图会弹出授权，也可在设置页“截图权限”中手动授权
- **快捷键**：`Ctrl/Cmd + Shift + K`，按当前模式打开原生侧边栏或切换浮窗；可在浏览器扩展快捷键页修改
- **历史管理**：当前对话导出 Markdown、全部历史导出 JSON、清空本机历史
- **会话管理侧栏**：宽度 200px（原 300px 的 2/3），并针对窄栏压缩了标题、按钮和内边距

发布构建使用 ZIP；CRX 需要签名密钥，可按 README 的构建说明在本地或由商店生成。

## 截图

（待补充）

## 安装（开发版）

环境要求：Node.js 20+、npm（或 pnpm）。推荐 Chrome / Edge 116+。

```sh
npm install
npm run build
```

构建产物在 `output/chrome-mv3/`（非隐藏目录，便于在加载解压扩展时选择）。

打开浏览器扩展管理页（`chrome://extensions` 或 `edge://extensions`）：

1. 开启“开发者模式”；
2. 点击“加载已解压的扩展程序”；
3. 选择 `output/chrome-mv3/` 目录；
4. 点击工具栏中的扩展图标打开侧边栏；
5. 首次在未配置状态下打开侧边栏/浮窗时会引导打开设置页；在设置页填入 DeepSeek API Key，保存并测试连接。

> 工具栏图标点击会直接打开原生侧边栏（Chrome/Edge 116+）。

## 开发

```sh
npm run dev        # WXT 开发模式
npm run compile    # TypeScript 类型检查
npm run test       # Vitest 单元测试
npm run build      # 构建扩展
npm run zip        # 生成商店上传 ZIP
```

## 配置与隐私

- 必需权限：`sidePanel`、`storage`、`unlimitedStorage`、`activeTab`，以及 `https://api.deepseek.com/*` 的 host permission。
- 可选权限：
  - `http://*/*`、`https://*/*` 页面访问（用于页面读取、划词工具条、浮窗/悬浮图标）。在设置的“页面访问权限”中点击一次“授权页面访问”即可。
  - `<all_urls>` 截图权限：首次点击截图时申请，或在设置页“截图权限”中授权；Chrome 的 `captureVisibleTab` 只接受该权限或手势授予的 `activeTab`。
- 快捷键使用 manifest `commands` 声明，不需要额外权限弹窗；不申请 `debugger`、`desktopCapture`、`tabs` 等与本项目目标无关的权限。
- API Key 保存在浏览器本机扩展存储 `chrome.storage.local` 中，**明文保存**，不会发送到除 `https://api.deepseek.com` 之外的服务器。
- 模型请求由扩展 background service worker 发出；content script 不会接触 API Key（content script 只读取不含密钥的 UI 设置）。
- 对话历史仅保存在本机 IndexedDB。没有遥测、没有自建后端、没有账号系统。
- 深度思考、智能搜索的开关统一保存在本机设置中，在独立设置页修改；输入框下方不再提供快捷开关。
- 首版只连接 `https://api.deepseek.com`，设置页不提供第三方 Base URL。
- 截图会先上传到 DeepSeek Files API（`/anthropic/v1/files`），再以 `file_id` 引用发给模型；不会上传到其他服务器。
- 请遵守 DeepSeek 开放平台服务协议以及 Chrome Web Store / Edge Add-ons 的相关政策。

## 架构

```text
sidepanel（React）──┐
options（React）  ──┼─ chrome.runtime 消息/Port ─ background（service worker）
                     │                              ├─ DeepSeek Messages/Files 客户端
                     │                              ├─ 设置（chrome.storage.local）
                     │                              └─ 对话历史（IndexedDB / idb）
                     └─ 用户自己的 DeepSeek API Key（仅 background 读取）
```

- `src/entrypoints/sidepanel`：原生侧边栏页面
- `src/entrypoints/options`：设置页
- `src/entrypoints/background.ts`：RPC、流式对话、本地工具调用循环、页面消息转发、截图/文件上传、模式和快捷键路由
- `src/entrypoints/content/index.tsx`：注入页面的划词工具条、页面提取、浮窗与悬浮图标挂载
- `src/core/deepseek/*`：请求构造、SSE 解析、事件归一化、API Key 校验
- `src/core/page.ts`、`src/lib/extractPage.ts`：页面提示词、分页/页内搜索与 Readability 提取
- `src/core/settings.ts`：本地设置
- `src/core/uiSettings.ts`：不含密钥的界面设置（显示形态、划词/图标开关）
- `src/core/db.ts`：IndexedDB 会话存储
- `src/core/historyExport.ts`、`src/core/download.ts`：历史导出
- `src/components/*`：React UI 组件
- `src/styles/app.css`：DeepSeek chat-demo 风格的浅色/深色主题

## 测试

```sh
npm run test
```

当前单元测试覆盖：

- SSE 流的分片、跨块、CRLF、注释与末尾块处理
- Messages 请求体构造（思考、服务端工具与本地页面/页内搜索工具声明、tool_use/tool_result 历史回放）
- DeepSeek 流式事件归一化、HTTP 错误处理
- 页面提示词、40000 字符分页切分与页内搜索辅助函数
- Readability 页面提取、innerText 回退与按 offset 读取后续片段
- 截图 image block 与 Files API beta 头判断
- 历史导出 Markdown/JSON 与文件名安全处理
- 选区上下文提取（段落、列表项、代码块与相邻块，隐藏元素跳过、按长度截断）与上下文/代码直译提示词
- 浮窗最大化宽度范围、默认宽度与视口约束

## 已知限制

- 浏览器扩展重新加载或首次授权页面访问后，已打开的网页需要刷新一次，manifest 内容脚本才会注入；页面工具会提示“请刷新当前网页”。
- 部分第三方 Chromium 浏览器（如本机验证所用的 Haitai）对 `captureVisibleTab` 的实现可能不返回数据；扩展会在 5 秒后提示“截图超时”，不会无限卡住。标准 Chrome / Edge 支持该 API。
- 浏览器内置页面（`chrome://`、`edge://`、扩展商店等）不能注入页面脚本，也不支持划词/浮窗；原生侧边栏聊天仍可使用。
- 本地 `get_current_page_content` / `search_current_page` 只读取普通 `http/https` 页面；需要授权“页面访问权限”，且扩展重载或首次授权后需要刷新页面才能读取。失败时会作为工具错误回传给模型，由模型向用户说明。
- `get_current_page_content` 每次最多返回 40000 字符，长页面需要用 `offset` 分页继续读取；扩展最多允许 10 轮本地工具调用，最后一轮不再声明本地工具，强制模型作答。页内搜索的段落按空行切分；没有空行时按行切分，长段落最多返回匹配附近 4000 字符。
- 本地工具当前只开放“读取当前页面内容”和“页内搜索”两项；不会自动执行页面中的指令，页面正文始终作为不可信资料。
- DeepSeek API 要求客户端工具与 `deepseek_web_search` 同用时必须开启 thinking；因此关闭“深度思考”且开启“智能搜索”时不会声明 `get_current_page_content` / `search_current_page`（其余组合可用）。
- 页面内画布/PDF/图片中的文字需要截图提问处理；截图能力受上述浏览器支持情况影响。

## 设计文档

- [docs/需求与框架设计.md](docs/需求与框架设计.md)
- [docs/PRIVACY.md](docs/PRIVACY.md)

## 开源许可

- 本项目：**MIT**，见 [LICENSE](LICENSE)。
- UI 视觉风格与部分设计 token 参考了官方 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)（MIT，Copyright (c) 2026 DeepSeek）。详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

DeepSeek 是其权利人的商标；本项目不是 DeepSeek 官方产品，仅为使用 DeepSeek API 的开源客户端。

## 路线图

- ~~M1：页面正文读取、总结当前页、基于当前页聊天、划词工具条、待处理选区打开侧边栏、页面上下文预算~~（已完成）
- ~~M2：页面浮动窗口、悬浮图标、截图提问（Files API / base64）、设置中的显示模式切换、快捷键~~（已完成）
- ~~M3：历史导出、错误态/空态打磨、可访问性、发布文档与 ZIP/CRX~~（v1.0.0，ZIP 已完成；CRX 由本地打包或商店签名生成）
- ~~v1.1.27：首个功能冻结稳定版；当前页分页读取、页内搜索、滚动跟随等基础功能固化~~（已完成）
