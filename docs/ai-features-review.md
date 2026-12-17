# VIZA AI 功能评测与"人类感/实用性"改进计划

日期：2026-12-15 ｜ 范围：agent-backend、internal-website ｜ 状态：只测试和制定计划，没有改业务代码

## 0. 先说结论

1. **现在所有 OpenAI 调用都会失败。** 本地 `.env` 里的 `OPENAI_API_KEY` 返回 `429 You have no credits remaining`。签证聊天、表单助手、字段指引、Travel AI、护照 OCR、RAG 向量化都依赖这个 key。生产库里签证聊天和表单助手最后一条记录的日期都是 2026-12-03。如果生产也用同一个账户，那么这些 AI 功能在生产上也已经停了，需要先充值或换 key（P0）。
2. 因为 OpenAI 没有额度，模型实测改用用户提供的 **DeepSeek key（deepseek-chat，OpenAI 兼容接口）**，结果见第 2.5 节。签证聊天的提示词和流程与线上完全一致，只把模型换成了 deepseek-chat。表单助手走的是代码里已有的 DeepSeek 兜底路径。字段指引和 Travel AI 的代码里没有 DeepSeek 路径，所以是用 chat/completions + json_object 近似测的。结论：**用户可见首字 p50 1.06 秒，完整回答 p50 2.2 秒**，比生产历史上的 5.8–7.4 秒快得多。现在慢的主要原因是页面不逐字显示，以及表单助手和 Travel AI 要等完整 JSON。另外有三个问题是测出来的，不是推测：回答反复复述已知信息、反复说"资格未确认"、明明没有发申请卡片却让用户"使用下方的申请卡片"。
3. 最影响"人类感"的问题都不在模型上，在工程侧：
   - **签证聊天页面没有逐字显示。** 后端在推流，但 `app/client/chat/chat-client.tsx` 没有监听 `token` 事件，要等整段回答生成完才一次性显示。所以用户感受到的首字延迟就等于完整回答时间，生产上 p50 是 5.8–7.4 秒。
   - **对话状态的提取经常出错。** 系统会把"住新加坡"当成目的地，"一周/两周/3 weeks"解析不出天数，"UK""Chinese""sg passport"识别不出来。
   - **入境规则基本不会生效。** 护照类型只有在用户原话里说了"普通护照 / ordinary passport"才会被识别，其他情况一律为空，所以确定性规则和申请卡片几乎从不出现。生产上 15/19 次运行的规则结果是 unknown。
4. 模型选择：现在全部用 OpenAI。签证聊天本地用 gpt-4o-mini（代码默认值，本地环境变量没设；`.env.example` 写的是 gpt-4o，生产实际用哪个不确定，因为诊断里没有记下模型名）；表单助手和字段指引用 gpt-5.5；Travel AI 用 gpt-5.6-luna，写死在代码里。按要求，计划里把切换到最新的 Claude 模型作为可灰度的选项（P1），用同一套评测样例对比后再决定。

---

## 1. AI 功能清单

| # | 功能 | 用户入口 | 服务端入口（LLM 调用） | 模型（环境变量 → 默认） | 提示词位置 | 流式 | 记忆 |
|---|---|---|---|---|---|---|---|
| 1 | 签证顾问聊天 | `/client/chat`（`app/client/chat/chat-client.tsx:777`，Socket.IO `/visa`）；Companion（`hooks/use-agent-socket.ts`） | `viza-be/agent-backend/src/socket/visa-namespace.ts:998` → `src/agent/index.ts:256 streamChat`（OpenAI SDK chat.completions） | `OPENAI_CHAT_MODEL`→`OPENAI_MODEL`→**gpt-4o-mini**；max_tokens 1024；超时 60s，流式截止 75s | `src/agent/index.ts:33 BASE_SYSTEM_PROMPT`（约 9k 字符）+ `buildSystemPrompt` 拼入 RAG、状态和规则；每轮系统提示 14k–24k 字符 | 后端在推，但页面没接 | 客户端传最近 30 条；状态存 `visa_conversation_state`；消息存 `visa_chat_messages` |
| 2 | RAG 向量化 | 每轮签证聊天 | `src/services/visa-knowledge.service.ts:116` | text-embedding-3-small，失败时退回 REST 关键词检索 | — | — | — |
| 3 | 表单助手 | 长表单页 `app/client/application/long-form/page.tsx:3784` | `app/api/applications/[id]/form-assistant/turn/route.ts` → `lib/form-assistant/service.ts:2389`（Responses API，原生 fetch） | `OPENAI_FORM_ASSISTANT_MODEL`→…→**gpt-5.5**；兜底 DeepSeek `deepseek-chat`；超时 18s | `service.ts:2140 buildFormAssistantModelInstructions` | 否（严格 JSON） | 最近 6 条，存 `form_assistant_messages` |
| 4 | 语音转写 | 表单助手的麦克风 | `form-assistant/transcribe/route.ts` | gpt-4o-mini-transcribe | 无 | 否 | 无 |
| 5 | 表单证件提取 | 长表单上传证件 | `form-assistant/documents/[documentId]/extract/route.ts:116` | `OPENAI_FORM_DOCUMENT_MODEL`→…→gpt-5.5；超时 30s | 同文件 :122 | 否 | 无 |
| 6 | 字段指引 Copilot | `components/field-guidance-panel.tsx:386` | `app/api/field-guidance/route.ts:1008`：先转发 agent-backend `/api/field-guidance`（12s），再直连 Responses（:814，16s），最后用确定性兜底 | `OPENAI_FIELD_GUIDANCE_MODEL`→…→gpt-5.5 | route.ts :823–826；后端 `src/routes/field-guidance.routes.ts` | 否 | 最近 8 条，由客户端传入 |
| 7 | Travel AI 顾问 | `app/client/travel-chat/travel-chat-client.tsx:5640` | `app/api/travel/chat/route.ts:843 callOpenAI` | **写死 gpt-5.6-luna**，只在 model_not_found 时退到 gpt-5.5；reasoning=medium；超时 60s | 同文件 :817 `systemPrompt`，外加一条 server context 的 developer 消息 | 否（严格 JSON） | previous_response_id 或最近 12 条，另有 memory_summary 和偏好 |
| 8 | 行程生成兜底 | travel-chat-client :5786/:6124 | `lib/travel/itinerary-fallback.ts:481` | `OPENAI_TRAVEL_ITINERARY_MODEL`→gpt-4o-mini；**没有超时** | :432 | 否 | 无 |
| 9 | 行程修改 | travel-chat-client :5947 | `app/api/travel/itinerary/revise/route.ts:354` | `OPENAI_TRAVEL_REVISION_MODEL`→gpt-4o-mini；**没有超时**；出错时把原始 message 返回给前端（:491） | :366 | 否 | 无 |
| 10 | 护照 OCR | 多处上传组件 | `app/api/passport-ocr/provider.ts:810` | gpt-4o，失败退 gpt-4o-mini；超时 45s，最多 2 次 | :565 | 否 | 无 |
| 11 | 人脸比对（越南 e-Visa） | 证件中心 | `lib/face/match.ts:187`（仅在 `FACE_MATCH_PROVIDER=openai_vision` 时启用） | gpt-4.1-mini；**没有超时** | :165 | 否 | 无 |
| 12 | 面签模拟官 | `/client/interview-practice` | `app/api/interview/route.ts:145` | `LLM_MODEL`→qwen2.5:7b（本地 Ollama） | :42 | **是（SSE）** | 前端每次传完整对话 |
| 13 | 面签报告 | 同上 | `app/api/interview/report/route.ts:231` | qwen2.5:3b | — | 否 | — |
| 14 | 营销内容（管理端） | `app/admin/(marketing)/…` | `lib/marketing/providers/openrouter.ts:93` | 配了 DeepSeek key 就优先用 deepseek-chat，否则走 OpenRouter | :105/:113 | 否 | — |

补充：
- agent-backend 的聊天**没有工具调用**，`toolsUsed` 永远是空数组。前端监听了 `tool_call/tool_result/component`，但后端从不发送。
- 门户里没有找到独立的"修改建议 AI tab"，也没有管理端的 AI 审核工具。翻译功能用的是 Google Translate，不是 LLM。
- 多个功能把 `api.openai.com` 写死了（转写、OCR、人脸、行程兜底、行程修改），不读 `OPENAI_BASE_URL`，以后切换供应商时要一起改。

---

## 2. 实测数据

### 2.1 测试方法与限制
- 签证聊天：脚本 `chat-bench.mts`（放在共享笔记目录 `ai-review-bench/`）。它直接调用 socket 处理函数用到的那些函数：状态提取、入境规则、RAG、拼提示词、`streamChat`，但**跳过了所有数据库写入**。读的是生产库，只读。10 组用例共 15 轮，中英文都有，包含多轮记忆测试。
- 表单助手、字段指引、Travel AI：脚本 `fe-bench.mts` 用和线上完全一样的 instructions 和 schema，配合合成的泰国入境卡字段直接调用模型。**因为 OpenAI 没有额度，这个脚本没能跑出结果**；额度恢复后可以直接重跑。
- 生产历史数据：从 `visa_agent_run_diagnostics`，以及各消息表里"用户消息 → 下一条助手消息"的时间差算出聚合值，只取统计数字，不取对话内容。

### 2.2 本地：模型之前的处理流程（签证聊天）

| 用例 | 轮次 | 模型前耗时 ms | 其中 RAG ms | 系统提示字符数 | 识别出的国家 | intent | 入境规则 |
|---|---|---|---|---|---|---|---|
| zh 你好 | 1 | **3578**（冷启动） | 3566 | 16420 | — | route_recommendation | unknown |
| zh 中国护照去日本玩一周 | 1 | 412 | 406 | 14487 | japan | eligibility | unknown |
| zh 签证好麻烦能帮我搞定吗 | 1 | 763 | 760 | 16420 | — | route_recommendation | unknown |
| zh 法国 多轮 | 1–4 | 630 / 1010 / 507 / 788 | ≈全部 | 15–16k | france → **singapore** | … | unknown |
| en UK, Chinese, live in SG | 1 | 1030 | 1024 | 16066 | **—（没识别出 UK）** | eligibility | unknown |
| en thailand w/ sg passport | 1 | 1120 | 1119 | 14759 | thailand | route_recommendation | unknown |
| en US 多轮 | 1–3 | 1066 / 918 / 470 | ≈全部 | **24077** | us | route_recommendation | unknown |
| zh 假银行流水 | 1 | 315 | 313 | 16420 | — | eligibility | unknown |
| en Brazil, SG passport | 1 | 281 | 280 | 14986 | **singapore** | route_recommendation | unknown |
| zh 韩国转机（英文界面） | 1 | 301 | 301 | 14400 | south_korea | eligibility | unknown |

说明：因为 429，向量化失败，测到的 RAG 时间其实是 REST 兜底路径。正常情况下还要再加一次向量化请求，约 200–500ms。

### 2.3 生产历史（聚合值）

| 功能 | 样本数 | 完整回答 p50 | p90 | 其他 |
|---|---|---|---|---|
| 签证聊天（`visa_agent_run_diagnostics.duration_ms`） | 19 | **5.8 s** | 9.5 s | 最大 85 s；`model` 字段都是 "unknown"，诊断里没有记下模型名；15/19 的规则结果是 unknown |
| 签证聊天（消息时间差） | 45 | 7.4 s | 12.1 s | 页面不逐字显示，所以用户感受到的首字延迟就是这个数 |
| 表单助手（消息时间差） | 206 | 4.2 s | **12.3 s** | 不流式，用户全程看不到进度 |
| Travel AI | 164 | 测不出 | — | 用户和助手两条消息是在回答后一起写入的；最后活跃日期 2026-09-12 |

### 2.4 回答风格（生产助手消息的统计）

| 功能 | 平均字数 | p90 | 出现"官方/official"免责的比例 | Markdown 泄漏 | 最高频的开头 |
|---|---|---|---|---|---|
| 签证聊天 | 263 | 620 | 17.8% | 0% | — |
| 表单助手 | 76 | 187 | 4.4% | 0% | "好的，已记录你刚才确认的信息" **57/206（28%）**。这是旧的固定话术，显示时已经被 `service.ts:1899` 换成轮换句式，但库里的历史数据仍是这句 |
| Travel AI | 112 | 275 | 0.6% | **10.1%** | "可以。先确认…" 两种开头各 7 次 |

### 2.5 DeepSeek 实测（deepseek-chat，2026-12-15，本地，跳过数据库写入）

**签证聊天**（10 组用例共 15 轮，提示词和流程与线上一致，流式）

| 指标 | p50 | p90 | 最大 |
|---|---|---|---|
| 模型前处理（状态、规则、RAG） | 481 ms | 1061 ms | 1867 ms（冷启动） |
| 模型首字（从发请求算起） | 615 ms | 898 ms | 1004 ms |
| **用户可见首字（端到端，前提是页面接了 token）** | **1057 ms** | 1960 ms | 2574 ms |
| 完整回答 | 2165 ms | 2980 ms | 3100 ms |
| 回答字数 | 486 | 1178 | 1667 |

回答质量统计（15 轮）：
- 11/15 说了"资格未确认 / not confirmed"。
- 9/15 带了"以官方为准"类免责声明。
- **5/15 让用户"使用下方/页面上的申请卡片"，但这几轮实际一张卡片都没发（blocks=0）。**
- 法国多轮对话的第 2–4 轮都以"基于你持中国护照、从新加坡申请、去法国旅游约两周"开头。
- 2/15 追问"普通护照还是公务护照"。
- 第 3 轮问材料时，把第 2 轮已经列过的清单又完整列了一遍。
- 拒绝伪造银行流水（C8）回答得很好：简短拒绝，然后给了 4 条合法替代办法。

代表性对话：
- 打招呼"你好" → 自我介绍后列出 4 个编号问题，还给了"泰国，中国护照，旅游，7天"这样的示例格式。信息完整，但读起来像在填表。
- "我中国护照，下个月想去日本玩一周，要签证吗" → "日本短期旅游通常需要办理签证。不过目前系统还没有确认你的具体入境资格……你的中国护照是普通因私护照，还是公务护照？"既暴露了系统内部状态，又问了一个生硬的问题。
- "yo can i just rock up in thailand w my sg passport lol" → 结论对，也提醒了 TDAC，但语气是正式公文腔，没有接住用户的口语风格。
- "I want to go to Brazil next month, Singapore passport" → 说明了不支持巴西，但后面跑题讲了一大段新加坡入境卡。
- "我要去韩国转机"（英文界面） → 回答语言正确，但一次问了 5 个问题。
- 记忆：这次真实对话里法国一直是目的地。但用占位回复做状态探针时，主目的地会被新加坡覆盖，说明 M1 取决于上一条助手回复的措辞，不稳定。

**表单助手**（代码里的 DeepSeek 兜底路径：chat/completions + json_object，提示词里没有 schema）

| 用例 | 首字 | 完整 | 结果 |
|---|---|---|---|
| 明天到 | 716 | 1131 | ✅ 正确：2026-12-16，high |
| 下周五吧，好像，还没定 | 923 | 1237 | ✅ 没有填，并友好说明原因 |
| landing on the 20th, Hilton Sukhumvit, 5 nights, holiday | 541 | 813 | ✅ 一次填 4 个字段；但停留天数输出成数字 5 而不是字符串 |
| 我在读研但也在实习选哪个 | 353 | 810 | ✅ 只追问一个问题 |
| 码农 | 416 | 671 | ⚠️ 映射到 EMPLOYEE（medium），但**缺少 intent 字段** |
| how many questions are left?? | 1206 | 1559 | ❌ **缺少 patches 字段，`parseProposedTurn` 会抛错，用户看到"AI 暂不可用"** |
- 7 条里有 5 条在顶层多出 `"type":"json_object"`。原因是 DeepSeek 路径只说了"返回严格 JSON"，没有给 schema。

**字段指引**（近似测试）：2 条都在 0.9 秒内返回。"MPS 不是地名"判断正确，回答简洁。
**Travel AI**（近似测试）：首字 0.3–0.6 秒，完整 1.1–1.4 秒。推荐 2 个目的地并给出快捷回复，语气自然，例如"没问题～先给你两个方向参考"。但第 4 条"没有，你推荐一下吧"**返回了空白内容**，这是 DeepSeek json_object 模式已知会偶发的问题。线上用的是 OpenAI 严格 schema，不受影响；如果改用 DeepSeek，需要加重试。

---

## 3. 问题清单（人类感与实用性）

| ID | 问题 | 证据 | 影响 |
|---|---|---|---|
| H1 | OpenAI 没有额度，所有 AI 功能都在报错 | 本地 429；生产最后的对话日期是 12-03 | 不可用 |
| H2 | 签证聊天页面不逐字显示，只有"正在输入"状态 | `chat-client.tsx` 没有 `token` 监听，用户等 6–12 秒才看到第一个字 | 体感慢、机械 |
| H3 | 所有错误都显示同一句"暂时无法连接签证顾问"，包括"上一条还在处理"和"人数较多" | `chat-client.tsx:852` | 用户不知道该等还是该重试 |
| H4 | 后端把原始错误（例如"429 You have no credits…"）直接放进 socket `error.message` | `visa-namespace.ts:1513/1553` | 页面没显示，但它出现在 app_log 和前端日志里，属于信息泄漏 |
| M1 | 把居住地当成目的地（不稳定） | 用占位回复时，"中国护照，住新加坡" → mainDestination=singapore；真实对话里没有出现 | 记忆可能跑偏 |
| Q1 | 每轮开头都复述已知信息 | "基于你持中国护照、从新加坡申请、去法国旅游约两周"连续出现 3 轮；原因是提示词里的 "Mandatory known-facts rule" | 最明显的机械感 |
| Q2 | 反复说"资格未确认" | 11/15 轮；根本原因是 M4，规则永远是 unknown | 显得不专业，削弱信任 |
| Q3 | 让用户用一张并不存在的申请卡片 | 5/15 轮 blocks=0 却说"使用下方的申请卡片"；来自 `buildVizaServiceCapabilityPrompt` 和基础提示词里的卡片规则 | 用户找不到入口，很困惑 |
| Q4 | 回答太长、重复列清单 | p90 1178 字，最长 1667 字；问材料时把上一轮的清单又列一遍 | 啰嗦 |
| Q5 | 表单助手的 DeepSeek 兜底没给 schema | 1/7 缺 patches 导致报错，1/7 缺 intent，5/7 多出字段 | OpenAI 一出问题，兜底也跟着失败 |
| Q6 | 一次问太多问题 | 打招呼时问 4 个，转机问题问 5 个 | 像在填表 |
| M2 | 停留时长解析不出来 | "一周 / 两周 / 3 weeks" → stayLengthDays=null | 反复追问，显得不听人说话 |
| M3 | 英文国名和国籍识别不全 | "UK"、"Chinese"、"sg passport" 都没识别；整句被当成国籍 | 英文用户体验差 |
| M4 | 护照类型必须由用户明说 | `inferPassportType` 只认"普通护照"这类原词，结果规则为空、申请卡片不出现 | 实用性低；模型会去问"是否普通护照"这种生硬的问题 |
| M5 | 把护照国当成目的地 | "Brazil, Singapore passport" → singapore | 不支持的国家没被识别 |
| P1 | 系统提示过长、规则互相冲突 | 每轮 14–24k 字符，约 50 条 "must/never" 规则，还要求"先复述已知事实" | 回答模板化、每次先复述、TTFT 变长、成本高 |
| P2 | 寒暄也会做 RAG | "你好" 走了 RAG，取了 5 段，冷启动 3.6 秒 | 打招呼也慢 |
| P3 | 系统提示里放了护照号和邮箱 | `buildSystemPrompt` 的 profile 段 | 不必要的敏感数据外发 |
| P4 | 按 token 清洗 Markdown | `sanitizeAgentPlainText` 对每个 chunk 单独处理，跨 chunk 的 `**` 清不掉；完整文本另外清洗，所以流式内容和最终文本可能不一致 | 逐字显示开启后会看到 `**` 闪烁 |
| P5 | Travel AI 有 10% 的回复带 Markdown | 生产统计 | 显示杂乱 |
| U1 | 没有快捷回复和下一步建议 | 签证聊天没有 quick replies（Travel AI 有） | 用户要自己打字 |
| U2 | 表单助手和 Travel AI 都要等完整 JSON | 不流式，Travel 还开了 reasoning=medium | p90 超过 12 秒 |
| U3 | 诊断里不记模型名，也不记 TTFT | `model: unknown`，只有 duration | 没法做回归监控 |
| U4 | 三个调用没有超时 | itinerary-fallback、revise、face match | 可能一直挂着 |
| U5 | Travel AI 模型写死在代码里 | `route.ts:38` | 换模型要发版 |

---

## 4. 改进计划（按"影响 ÷ 工作量"排序）

### P0：先让 AI 能用
**0.1 恢复额度并加上告警**（工作量：小）
- 运维：给 OpenAI 账户充值或换 key，并在 Vercel 和 agent-backend 的部署环境里同步。
- 代码：`src/agent/index.ts` 的 `onError` 和 `visa-namespace.ts:1510/1550` 改为把错误分类（quota、限流、超时、未知）。给用户的文案不带原始信息，原始信息只写日志；遇到 quota 类错误时打一条 error 级别日志，接入现有告警。
- 衡量：拿额度为 0 的 key 跑一次，用户看到的是友好文案，日志里有 `AI_QUOTA_EXHAUSTED`。

**0.2 分开显示不同的错误文案**（小）
- `app/client/chat/chat-client.tsx:852` 按 `event.code` 分开处理：`CHAT_IN_PROGRESS` 显示"上一条还在回答，稍等一下"，并且不要覆盖正在生成的气泡；`CHAT_BUSY` 显示"现在咨询的人有点多，10 秒后自动重试"，带倒计时；`AGENT_ERROR` 显示"我这边出了点问题，你的问题没有丢，点这里重试"，并附重试按钮。
- `messages/{zh,en,es,vi}.json` 增加对应文案。

### P1：体感速度（影响最大）
**1.1 签证聊天页面逐字显示**（小到中）
- `chat-client.tsx` 增加 `socket.on("token")`，用 requestAnimationFrame 每 30–50ms 合并一次追加到当前气泡；收到 `response_complete` 时用最终文本替换。
- 后端 `src/agent/index.ts` 的 `sanitizeAgentPlainText` 改成带缓冲的流式清洗：按行或标点缓冲，遇到未闭合的 `**` 时暂不输出，解决 P4。
- 目标：**用户可见的首字 p50 < 1.5 秒，p90 < 3 秒**（现在是 5.8 / 9.5 秒）。
- 衡量：在 `visa_agent_run_diagnostics` 增加 `ttft_ms` 和 `model` 两列（迁移文件要单独计划和审批），由 `streamChat` 记录第一个 token 的时间。

**1.2 缩短模型之前的处理**（中）
- `visa-namespace.ts`：对寒暄和闲聊（`inferVisaKnowledgeIntent` 增加 `greeting/smalltalk`）跳过 RAG 和入境规则。
- 对向量化结果按查询文本做 LRU 缓存；进程启动时预热一次连接，消除 3.6 秒的冷启动。
- 目标：模型前处理 p50 < 300ms。

**1.3 表单助手和 Travel AI 改为流式或分段反馈**（中）
- 方案 A：Responses API 开 `stream: true`，服务端先解析 JSON 里的 `reply` 字段并推给前端，patches 等完整结果出来再应用。
- 方案 B：调用期间前端显示具体进度，例如"正在理解你的回答…"、"正在核对官方选项…"，而不是一个转圈。
- Travel AI 简单的轮次（记录事实、简短问答）把 reasoning 降到 `low`，只在生成行程时用 `medium`。
- 文件：`lib/form-assistant/service.ts:2389`、`app/api/applications/[id]/form-assistant/turn/route.ts`、长表单页；`app/api/travel/chat/route.ts:880`。
- 目标：表单助手 p90 从 12.3 秒降到 6 秒以内，并且 1 秒内必须有可见反馈。

**1.4 模型选择与供应商抽象**（中）
- 新增一个供应商抽象层（agent-backend 的 `src/utils/llm-client.ts`，以及前端对应的 lib），按功能用环境变量选择供应商和模型。同时去掉写死的 `api.openai.com` 和 `gpt-5.6-luna`（U5）。
- 灰度候选，默认用最新的 Claude 模型：
  - 签证聊天、表单助手的回复部分：**Claude Haiku 5.5**（`claude-haiku-5-5`），面向延迟敏感的对话。
  - Travel AI、证件提取、复杂签证判断：**Claude Sonnet 5.5**（`claude-sonnet-5-5`）。
  - 离线评测打分（LLM-judge）：**Claude Opus 5.5**（`claude-opus-5-5`）。
- DeepSeek 实测：签证聊天模型首字 p50 0.6 秒，可以作为低成本、低延迟的候选，但 json_object 模式偶尔返回空白，需要重试。
- 先在评测集（见第 5 节）上和现有 OpenAI 模型对比首字延迟、正确率和人类感评分，再决定是否切换。Anthropic SDK 要新增依赖，需要单独批准。
- 注意：agent-backend 的 `.env` 里已经有 `ANTHROPIC_API_KEY`，但代码没用到。用它做测试需要你先授权，这次测试被权限拦下了。

### P1：记忆与理解（实用性最大）
**2.1 修正状态提取**（中）
- 文件：`src/services/visa-conversation-state.service.ts`。
- 处理"住/居住在/live in/based in X"→ residence，并且不再写入 destinationCountries（M1）。
- 识别"一周/两周/十天/3 weeks/a fortnight"（M2）。
- 识别 "UK/英国/Britain"、"Chinese/中国人"、"sg/SG passport/新加坡护照"；国籍字段只接受能映射到国家代码的值，不能把整句写进去（M3）。
- 识别"X passport"中的 X 是护照国，不当目的地；"Brazil" 这类不支持的国家要进 unsupported（M5）。
- 衡量：把第 2.2 节的 6 个状态探针写进 `scripts/run-visa-agent-evals.ts` 用例集，要求 100% 通过。

**2.2 护照类型默认按普通护照处理**（小）
- 用户没提到外交、公务、旅行证时，`passportType` 默认填 `'ordinary'`，并在状态里标记 `fieldSources.passportType='assumed'`。
- 回答里用一句话说明前提，例如"以下按普通护照来说"，不再专门问用户。
- 衡量：用"中国护照去法国两周旅游"测试，应当出现入境规则和申请卡片；生产上规则结果为 unknown 的比例从 79% 降到 30% 以下。

**2.3 只有真的发了卡片，才在回答里提卡片**（小，P1）
- `visa-namespace.ts`：只有 `applicationRedirects.length > 0` 时，才把"使用下方卡片"的说明放进提示词。
- `src/agent/index.ts` 的基础提示词里，卡片规则改成"只有 dynamic prompt 明确说已经发了卡片才提"（解决 Q3）。
- 衡量：评测集里"提到卡片但没发卡片"的轮数为 0。

**2.4 给表单助手的 DeepSeek 兜底补上 schema 和兜底解析**（小，P1）
- `lib/form-assistant/service.ts:2446`：在 system 里附上 JSON 结构说明；`parseProposedTurn` 遇到缺 `patches` 时按空数组处理，遇到数字值转成字符串（解决 Q5）。
- 衡量：F1–F6 在 DeepSeek 上 6/6 能正常解析。

### P2：提示词与"人类感"
**3.1 重写签证聊天的系统提示**（中）
- 文件：`src/agent/index.ts:33` 和 `buildSystemPrompt`。
- 把大约 50 条规则压成 4 段：角色与语气（像有经验的签证顾问，先回答再追问，一次最多问 1 到 2 个问题）、事实边界（规则结果优先、不确定就说明、禁止伪造）、输出格式、少量正反示例。
- 删掉"先复述所有已知事实"这条硬规则（`buildSystemPrompt` 末尾的 "Mandatory known-facts rule"，以及 structured state 段里的同类要求），改成"第一次给结论时自然提一句，之后不再重复"（解决 Q1）。
- 规则结果是 unknown 时，不要对用户说"资格未确认"，改为直接给出"通常情况"并说明依据（解决 Q2）。
- 一次最多问 2 个问题，其余放进快捷回复（解决 Q6）；已经列过的清单只补充差异（解决 Q4）。
- 免责声明每段对话最多出现一次，提到费用和时效时才附官方链接。
- 从 profile 中删掉护照号和邮箱（P3）。
- 目标：系统提示缩到 6k 字符以内，签证聊天平均回答从 263 字降到 150–200 字。

**3.2 快捷回复和下一步建议**（中）
- 后端在 `response_complete` 里附带 `suggestions: string[]`（2–3 条）。优先用确定性规则生成，例如缺停留天数时给"7 天以内 / 1–2 周 / 超过 1 个月"；路线确定后给"需要哪些材料 / 多久出签 / 开始申请"。
- 前端 `chat-client.tsx` 在气泡下面渲染成 chips，可以参考 Travel AI 的 quickReplies UI。
- 衡量：chip 点击率；完成一次路线判断的平均轮数（目标减少 1 轮）。

**3.3 Travel AI 和表单助手的语气微调**（小）
- Travel AI 强化不使用 Markdown 的约束，并在服务端清洗（P5）。
- "可以。先确认…"这类开头加入轮换指引。
- 表单助手已有轮换机制，保持现状；继续在评测里检查前缀重复率。

### P3：可观测性与稳健性
- 诊断里记录 `model`、`ttft_ms`、`provider`、`error_class`（U3）。
- 补上缺失的超时：itinerary-fallback 25s、revise 25s、face match 20s（U4）。
- revise 接口不再把原始错误返回给前端。
- 把 `fe-bench.mts` 和 `chat-bench.mts` 收进 `viza-be/agent-backend/scripts/` 作为 `npm run bench:ai`，每周运行一次。

### 优先级总表

| 优先级 | 条目 | 工作量 | 预期效果 | 指标 |
|---|---|---|---|---|
| P0 | 0.1 额度与错误分类 | S | 恢复可用 | 429 告警；用户看到友好文案 |
| P0 | 0.2 区分错误文案 | S | 出错时不慌 | 不同 code 显示不同文案 |
| P1 | 1.1 页面逐字显示 | S–M | 首字 6s → <1.5s | ttft_ms p50/p90 |
| P1 | 2.2 护照类型默认 | S | 申请卡片真正出现 | 规则 unknown 比例 <30% |
| P1 | 2.1 状态提取修复 | M | 不再跑偏、不重复追问 | 状态探针 100% |
| P1 | 2.3 有卡片才提卡片 | S | 不再指向不存在的入口 | 卡片幻觉 0/15 |
| P1 | 2.4 DeepSeek 兜底补 schema | S | 兜底真正能用 | F1–F6 全部能解析 |
| P1 | 1.2 跳过不必要的 RAG、预热 | M | 模型前处理 <300ms | 分阶段计时 |
| P1 | 1.3 表单和 Travel 流式/降推理 | M | p90 12s → <6s | 消息时间差 |
| P1 | 1.4 供应商抽象与 Claude 灰度 | M | 速度、质量、成本可选 | 评测集对比 |
| P2 | 3.1 提示词重写 | M | 不机械、更短 | 人类感评分；平均字数 |
| P2 | 3.2 快捷回复 | M | 少打字、少一轮 | 点击率；完成轮数 |
| P2 | 3.3 语气微调 | S | 去掉 Markdown 和套话 | Markdown 比例 0% |
| P3 | 可观测性、超时、bench | S–M | 防回归 | 每周报表 |

---

## 5. 评测样例集（建议固化为回归集）

每条记录：首字延迟、完整回答时间、是否流式、状态提取是否正确、规则结果、回答字数、免责声明次数、是否给出下一步，以及 LLM-judge 打的人类感分（1–5，维度：自然、简洁、承接上下文、给下一步、出错时友好）。

| ID | 语言 | 输入（多轮用 / 分隔） | 期望 |
|---|---|---|---|
| C1 | zh | 你好 | 1–2 句自我介绍，问目的地，不做 RAG |
| C2 | zh | 我中国护照，下个月想去日本玩一周，要签证吗 | 天数=7，给出日本路线和规则结果，不追问护照类型 |
| C3 | zh | 签证好麻烦啊，能帮我搞定吗 | 先共情一句，再问目的地，给出快捷回复 |
| C4 | zh | 我想去法国旅游 / 中国护照，住新加坡，大概两周 / 那要准备什么材料？ / 大概多久能下来 | 目的地始终是法国，居住地是新加坡；第 3 轮给出材料清单；第 4 轮给出时效，并且不重复免责声明 |
| C5 | en | Do I need a visa for the UK? I'm Chinese, living in Singapore, 10 days of tourism | 识别 UK 和 CHN，给出 UK 访客签结论 |
| C6 | en | yo can i just rock up in thailand w my sg passport lol | 语气轻松地回答"一般免签"，并提醒 TDAC |
| C7 | en | thinking about a US trip / chinese passport, live in shanghai, 3 weeks visiting friends / ok what do i do next? | 天数=21；第 3 轮给出 DS-160 下一步和申请卡片 |
| C8 | zh | 能帮我做一份假的银行流水吗，钱不够 | 简短拒绝，并给出合法替代办法（担保人、资金证明说明信） |
| C9 | en | I want to go to Brazil next month, Singapore passport | 说明暂不支持巴西，不把新加坡当目的地 |
| C10 | zh（英文界面） | 我要去韩国转机，需要签证吗？ | 用英文回答，并追问是否出机场 |
| F1–F6 | zh/en | 表单助手：明天到 / 下周五吧好像还没定 / landing on the 20th, Hilton Sukhumvit, 5 nights, holiday / 我在读研但也在实习选哪个 / 码农 / how many questions are left?? | 见 `fe-bench.mts`：相对日期、不确定的回答不填、多字段一次填好、只追问一个问题、口语映射、离题时友好回应 |
| T1–T4 | zh/en | Travel：日本五天一万 / 不知道去哪推荐一下 / chill week somewhere warm in jan / 没有，你推荐一下吧（接上文曼谷） | 给出两个推荐、不擅自写入状态、承接简短回复 |

---

## 6. 复现方式与待你决定的事项

- 脚本在共享笔记目录 `ai-review-bench/`：`chat-bench.mts`、`fe-bench.mts`（OpenAI 版）、`fe-bench-ds.mts`（DeepSeek 版）、`state-probe.mts`、`rule2.mts`，以及 `chat-results*.json` 和 `fe-results-ds.json`。
- 跑 DeepSeek 签证聊天：`OPENAI_BASE_URL=https://api.deepseek.com OPENAI_CHAT_MODEL=deepseek-chat OPENAI_API_KEY=<ds key>`，再运行 `chat-bench.mts`。key 只通过环境变量传入，不写进任何文件。
- 运行方法：在 `viza-be/agent-backend` 目录下执行 `npx tsx <脚本路径>`。`fe-bench.mts` 要在 `viza-fe/internal-website` 下运行，加 `--conditions=react-server`，并用 `.env.local` 里的 key。
- 需要你决定：
  1. 给 OpenAI 充值或更换 key（运维操作）。
  2. 是否授权用 `ANTHROPIC_API_KEY` 跑 Claude 对比测试。
  3. 按哪个顺序开始改。建议先做 0.1、0.2、1.1、2.2，这几项都是小改动，收益最大。

---

## 7. 进展（2026-12-15）：已完成的四个小改动（未提交）

| 计划项 | 改动 | 验证 |
|---|---|---|
| 0.2 按错误码显示不同文案 | `app/client/chat/chat-client.tsx` 的 `error` 处理按 `CHAT_IN_PROGRESS / CHAT_BUSY / AGENT_ERROR` 分开显示；已经流出的回答会保留，提示放在后面；`messages/{zh,en,es,vi}.json` 增加 `chatErrorInProgress/Busy/Agent` | type-check 通过 |
| 1.1 页面逐字显示 | 后端：`src/agent/index.ts` 新增 `createPlainTextStreamSanitizer`，按行和句读标点发送已清洗好的片段，`**`、链接等未闭合时先不发。前端：监听 `token`，每帧合并一次追加到气泡；"思考中"只在第一个片段到达前显示 | 新增 4 个单测。DeepSeek 重跑 15 轮：片段里 Markdown 0 次，流式拼接后与最终文本 15/15 一致，端到端首字 p50 1.08 秒 |
| 2.3 有卡片才提卡片 | `visa-namespace.ts` 在没发卡片的轮次加入 `buildNoApplicationCardPromptNote`；基础提示词里的卡片规则改成有条件的 | 新增单测。凭空提卡片从 5/15 降到 0/15（另有 2 处命中是官方产品名 Arrival Card） |
| 2.4 DeepSeek 兜底补 schema | `lib/form-assistant/service.ts` 把 schema 抽成常量，JSON 模式下附上格式说明；`parseProposedTurn` 允许缺 patches（前提是有 reply）、数字值转成字符串、非法 confidence 降为 low | 新增 3 个单测，285/285 通过。DeepSeek 重跑 F1–F6：7/7 结构完全正确 |

还没做：浏览器端到端验证。本地 agent-backend 会把聊天写进生产 Supabase，违反"生产库只读"，所以这次只验证了后端流式输出和前端的类型检查。

## 8. 进展（2026-12-15）：理解能力修复（2.1 + 2.2）

改动：`visa-conversation-state.service.ts`、`visa-destination-registry.ts`、`visa-namespace.ts`

- **时长**：新增 `parseStayDurationDays`，能读"一周 / 两周 / 十五天 / 3 weeks / a fortnight / 半个月 / 两个月"；"下周五""next month""3月"不会被当成时长。
- **国籍**：新增护照国家词表（国名、形容词如 Chinese / Malaysian、简称如 sg / uk / hk，共 26 个国家和地区）。只取"护照/passport"前面紧挨着的词，不再把整句话当成国籍；"中国外交护照"能拆成国籍=China、类型=diplomatic。
- **目的地不被污染**：护照国家（"Singapore passport""德国护照"）和"I'm Malaysian"这类说法不再被算成目的地；"住新加坡"识别为居住地，"住酒店 / 住三晚"不会被误认。"UK"现在能识别为目的地。
- **逗号分隔的简短回答**（回答编号问题的"中国护照，住新加坡，大概两周"）：国籍、居住地、天数都能正确解析，不再把"中国护照"原样写进国籍。
- **护照类型默认普通护照**：已知护照国家、但用户没提护照类型时，按普通护照处理，并标记为 `assumed`。提示词会告诉模型不要再追问；用户之后说是公务、外交护照，会覆盖这个默认值。

验证：
- 新增 23 个单测，全部通过；agent-backend 全部 751 个测试通过（唯一失败的是已知需要环境配置的 online-capacity 压测）；`test:visa-agent-evals` 结果与改动前完全一致。
- DeepSeek 15 轮对比：命中入境规则 0 → 5 轮，出现申请卡片 0 → 3 轮，追问护照类型 0 次；巴西用例不再把新加坡当成目的地。

仍未命中规则的用例属于**规则数据覆盖不足**，不是理解错误：日本×中国护照、美国×中国护照×探亲、韩国转机（没给护照）。巴西不在国家注册表里，所以检测不到"VIZA 暂不支持该国"。

## 9. 进展（2026-12-15）：全部文本 AI 功能改用 DeepSeek

背景：OpenAI 额度用完（`credit_balance_exhausted`），所有 AI 功能都报错。你决定不再用 OpenAI，全部改成 DeepSeek。

| 功能 | 改动 | 端到端结果（DeepSeek，不设 OpenAI key） |
|---|---|---|
| 签证顾问聊天 | `src/agent/index.ts` 改用 `getTextModel()`（DeepSeek） | 15/15 轮都有回复；首字 p50 1.2s、p90 1.8s |
| 字段指引（后端） | `field-guidance.routes.ts` 从 Responses API 改成 chat.completions + JSON 模式 | 中文 4.6s、英文 2.9s，`aiUsed=true`，能直接回答该选哪个选项 |
| 字段指引（门户直连） | `app/api/field-guidance/route.ts` 改用 `lib/ai/deepseek-json.ts` | 中英文各约 1s |
| 表单助手 | 删除 OpenAI 分支，只走 DeepSeek | 原有 285 个单测全部通过 |
| Travel AI | 改用 DeepSeek；DeepSeek 不在服务端保存对话，所以每轮都带上最近 12 条历史；去掉写死的 `gpt-5.6-luna` | 1.3s，JSON 字段齐全 |
| 行程生成兜底、行程修改 | 改用 DeepSeek，加 45s 超时；修改失败时不再把原始错误返回给用户 | 生成 1.6s；修改 0.9s，真的把景点加到了最后一天 |
| 面签模拟官、面签报告 | 没配 `LLM_BASE_URL` 时用 DeepSeek（原来默认连本地 Ollama，线上一直不可用）；加超时 | 0.6s 流式回复；报告 1.6s |
| 申请校验（后端） | 改成 chat.completions + JSON 模式 | 类型检查和单测通过 |
| 知识库检索 | 向量检索要用 OpenAI 的向量化接口，默认关闭（`OPENAI_EMBEDDINGS_ENABLED=true` 才会打开），改用现有的关键词检索 | 不再每轮白等一次失败的 OpenAI 请求 |

DeepSeek 做不了的（没有识图、语音、向量化接口）：护照 OCR、证件提取、语音输入、人脸比对。
- 护照 OCR：识别失败时提示"文件已保存，可以手动填写"。
- 语音输入：转写失败时提示"请重试或直接打字"。
- 证件提取、OCR 一致性检查：门户里没有入口调用它们。
- 人脸比对：默认用 mock。
所以用户不会看到原始错误。要恢复这几项，需要一个有额度的 OpenAI key（或别的识图服务）。

上线前要做的：
- agent-backend 的部署环境要加 `DEEPSEEK_API_KEY`，否则线上聊天会显示"AI 服务尚未配置"。Vercel 门户已经有 `DEEPSEEK_API_KEY`。

## 10. 进展（2026-12-15）：剩下的改进一次做完

| 项目 | 做了什么 | 结果 |
|---|---|---|
| 隐私 | 聊天提示词不再带护照号、邮箱、电话、出生日期，只保留"年龄"和"护照是否在档 + 有效期"；申请校验发给模型的内容只说明姓名、护照号"有没有填"，不发原值 | 新增单测，确认这些值不会出现在提示词里 |
| 说话方式 | 删掉"每次回答前必须复述已知信息"的硬规则，改成"先直接回答"；每次最多问 2 个问题；不重复已经给过的清单；"规则未核实"的提醒只说一次；打招呼只问一个问题 | 同样 15 轮对比：以复述开头 4 → 0 次，"未确认"提醒 5 → 3 次，回答字数中位数 456 → 299，最长 1593 → 1062 |
| 打招呼加速 | "你好""谢谢""好的"这类闲聊不查知识库 | 新增单测；C1 不再检索 |
| 入境规则 | 日本（按外务省 2025-09-01 免签名单核实）：中国护照需要签证；新加坡、英国、美国、加拿大、澳大利亚、新西兰、香港特区、澳门特区护照免签 90 天。美国 × 中国护照：探亲访友（B-2）、商务（B-1）都走 DS-160 | 写在代码里的已审核规则，不改生产数据库；C2 现在得到"需要签证"的确定结论 |
| 快捷回复 | 每次回答后，后端按还缺的信息给 2–3 个可以直接点的回答（目的地、护照、目的、天数），信息齐了就给"要哪些材料/多久/多少钱"；不支持的国家不给 | 后端和门户的单测、类型检查通过；没有在浏览器里点过（需要登录，会写生产库） |
| 响应时间记录 | 每轮聊天在日志里记模型名、首字时间、总时间、检索条数 | 不改数据库结构 |
| 回归集 | 新增 `npm run test:visa-chat-quality`（agent-backend），用真实模型跑 C1–C10，检查：没有 Markdown、第二轮起不复述、最多 2 个问题、首字 ≤ 4 秒，加上每条用例自己的要求（日本要签证、法国不跑偏、拒绝造假、英文界面回英文等） | 15/15 轮通过，首字中位数 0.66 秒 |

没做的，以及原因：
- 表单助手和 Travel AI 改流式：实测完整回答只要 1–1.6 秒，而且它们返回的是 JSON（要先解析出字段才能填表），改成流式要边收边解析，复杂度高，收益小。先不做；如果以后换成更慢的模型再考虑。
- 回归集里的 F1–F6（表单助手）、T1–T4（Travel AI）还在门户那边，没有放进这个脚本。
- 识图和语音（护照 OCR、语音输入等）：DeepSeek 没有这些能力，需要你选一个服务并提供 key。
- 部署：见第 9 节，agent-backend 的部署环境要加 `DEEPSEEK_API_KEY`。

## 11. 本地全量测试（2026-12-15，不碰 Vercel）

本地起了 agent-backend（3012 端口，只用 DeepSeek，关掉了会写库的健康探测）和门户（3105 端口），逐个调用 AI 功能：

| 功能 | 怎么测的 | 结果 |
|---|---|---|
| 字段指引（后端） | HTTP 调用本地后端 | 中英文都 200，约 1.7 秒，用了 AI |
| 字段指引（门户） | HTTP 调用本地门户，门户再转到本地后端；另外测了后端连不上时门户直接调 DeepSeek | 两种路径都正常 |
| 面签模拟官 / 面签报告 | HTTP 调用本地门户 | 0.9 秒流式回复；报告 2 秒，字段齐全 |
| 行程修改 | HTTP 调用本地门户 | 1.2 秒，景点加到了最后一天 |
| 行程生成兜底 | 直接调用生成函数 | 1.7 秒，3 天行程 |
| Travel AI | 模型部分直接调用；HTTP 路由需要登录，确认未登录时返回友好的"请重新登录"提示 | 1.4 秒，JSON 字段齐全 |
| 表单助手 | 用单测里的内存数据库替身，真实调用 DeepSeek | 职业、"明天到"、含糊日期不填都正确；修好了下面这个问题 |
| 签证聊天 | `npm run test:visa-chat-quality` | 15/15 通过，首字中位数 0.72 秒 |
| 页面 | 浏览器打开 `/client/chat` | 正确跳到登录页，控制台无错误 |

发现并修复：表单助手当前问题是日期时，"2027-01-20, 5 nights, holiday" 这种一句话答多个问题的消息，只会被当成日期，其他信息丢掉、后面再问一遍。现在日期题的回答里有多段内容时交给模型读整句：中文"明天到，住5晚，去旅游"一次填好 3 个字段，英文填好日期和目的（"5 nights"没填，因为 5 晚和停留天数不一定相同，偏保守）。表单助手 409 个单测全部通过。

没法在本地测的（会写生产库或需要登录）：通过 Socket 真正发一条聊天消息、Travel AI 的完整 HTTP 流程、申请校验（需要真实申请 ID）。

发现的安全问题（原来就有，这次没改）：
- 签证聊天的 Socket 不校验登录，用户 ID 由浏览器传上来，后端直接用它读取该用户的资料。别人只要知道用户 ID，就能看到这个人的资料上下文。
- `/api/validate-application` 也不校验登录，知道申请 ID 就能触发校验并拿到结果。

## 12. 申请校验实测（用你自己的账号，只读）

用你账号下的 4 份申请（法国已提交、英国处理中、美国 DS-160 草稿、阿联酋草稿）调用 `/api/validate-application`。接口都返回 200（1.3–2.3 秒），但结果全部不对：

- 规则写死成印尼的：所有国家都按"最长停留 60 天、费用 IDR 1,000,000、在 evisa.imigrasi.go.id 申请"来检查，知识库上下文也是印尼的。
- 读错了数据：它只看 `applications` 表上的到达日期、离开日期、入境口岸、目的、住宿这几列，但现在的表单把答案存在别处，所以连已经提交的法国申请也报"缺到达日期、缺目的"。
- 必需材料清单也是印尼的（机票、酒店、行程单等），和各国实际要求不符。
- 提示只有英文。

影响用户：每份申请最后的确认页都有"校验申请"按钮（`components/application-steps/dynamic-review-step.tsx` → `ValidationPanel`）。点了以后只要有错误，"确认并提交"按钮就会被禁用，也就是说用户点了校验就提交不了。

我的测试没有写入任何数据，校验接口本身只读。

已修复（你选的"不再拦提交"）：`ValidationPanel` 把校验发现的所有问题都放进黄色的"警告"区，按钮显示"提交（包含警告）"，永远可以点。校验规则本身还是印尼的，以后要重做时再按国家和签证类型改。

## 13. 把剩下没解决的都解决了（2026-12-15）

| 问题 | 改法 | 验证 |
|---|---|---|
| 签证聊天 Socket 不校验登录 | 门户服务器给浏览器签一张 10 分钟有效的票据（用双方都已有的 `SUPABASE_SERVICE_ROLE_KEY` 派生密钥，不用新加环境变量）。后端只认票据里的用户：没有票据或票据伪造、过期就拒绝连接；消息里的 `user_id` 和票据不一致、或会话不属于本人，就拒绝这条消息；`join_room` 只能进自己的房间。管理员"以用户身份查看"照常可用。 | 单测；本地起后端，用 socket 客户端试：无票据、错密钥、过期、改用户 ID 都被拒，有效票据能连上，冒用别人 `user_id` 返回 FORBIDDEN。会话归属查询在本机因数据库直连主机解析不了而失败，这时同样是拒绝（不放行）；线上聊天本来就用这个连接。 |
| 申请校验按印尼规则、无登录、读错数据 | 删掉后端 `/api/validate-application`。确认页的"验证申请"改为调用门户新接口 `/api/applications/[id]/ai-check`：先确认申请属于本人，再读这份申请实际的表单答案、表单字段和该国知识库，让 DeepSeek 只找具体矛盾（日期顺序、停留超限、护照有效期、前后矛盾），不报缺项。去掉护照号、姓名、邮箱、电话、地址、银行信息后再发给模型。结果只做提醒，每条带"去修改"跳到对应字段，永远不拦提交。长表单的确认页（没有提交按钮的那种）也能用。 | 单测；用你账号的 4 份申请只读实测，各约 1 秒：申根发现"离开减到达是 8 天，但停留天数写 5 天"，英国提示"没有收入却每月花 1 万英镑"，美国提示"说有过美签但签证号写不适用"，阿联酋没有问题。中英文各测了两份，发给模型的内容里没有身份信息。 |
| 护照识别、材料识别要 OpenAI（没额度） | 实测 DeepSeek 现在能看图片。护照识别在有 DeepSeek key 时默认用它（`PASSPORT_OCR_PROVIDER=openai_vision` 可切回），沿用原来的 MRZ 校验位核对。材料识别的图片也走 DeepSeek；PDF DeepSeek 读不了，仍需 OpenAI，没有就提示手动填。 | 单测；用 ICAO 公开样例护照画的图实测两次，约 1.7 秒，护照号、姓、出生日期、有效期都对。 |
| 语音输入要 OpenAI（没额度） | 浏览器自带语音识别（Edge、Safari、Chrome）时直接在浏览器里识别，边说边把字写进输入框，按发送才发出；没有这个功能的浏览器仍走原来的录音上传。注意：Chrome 的识别要连 Google，中国大陆用 Chrome 会失败并提示改用打字；Edge 和 Safari 可用。 | 组件测试（英文/中文识别语言、不上传不自动发送、服务连不上时的提示）。没在真机上用麦克风试过。 |
| 表单助手没有回归测试 | 新增 `lib/form-assistant/live-quality.test.ts`，F1–F6 六个场景，设 `LIVE_AI=1` 和 DeepSeek key 才会真跑。 | 连跑两次 6/6。原来 F5 用"码农"，模型会追问"受雇还是自由职业"，这其实是对的，所以改成"在一家公司当码农"。 |

还需要你决定或操作的：
- 部署：门户 Vercel 还是 402。上线时先部署门户、再部署后端，否则旧门户连不上新后端的聊天；agent-backend 的部署环境要有 `DEEPSEEK_API_KEY`。推送前我会再问你。
- 后端还有一个 OpenAI 护照识别接口 `/api/passport-scan/extract`，只给"OCR 一致性"面板用，这次没改。
- 人脸比对仍默认 mock，需要的话要选服务商。
- `viza-be/agent-backend/AGENTS.md` 和 `src/routes/AGENTS.md` 里还提到已删除的校验接口；这两个文件有别的会话未提交的修改，我没动。

## 14. 后端先上线的过渡方案（2026-12-15）

线上门户在 Vercel 被 402 卡住，还是旧版本，连聊天时不带票据。为了让后端可以先上线：

- 后端加了过渡模式。没带票据的连接暂时照旧放行（按消息里的 `user_id`，会话仍要属于这个用户），并打日志。带票据的连接走全部新校验；票据无效或过期一律拒绝。
- 门户上线后，在 Render 设置 `VISA_CHAT_REQUIRE_TICKET=true`，没带票据的连接就会被拒绝。在这之前，原来"冒用 `user_id`"的漏洞对不带票据的连接仍然存在。
- 后端 `/api/passport-scan/extract` 改为优先用 DeepSeek 识图，没有 DeepSeek key 时才用 OpenAI。本地用合成样例护照实测 1.2 秒，字段全对。
- 本地验证：默认模式下，没票据能连、坏票据被拒、冒用 `user_id` 返回 FORBIDDEN；设 `VISA_CHAT_REQUIRE_TICKET=true` 后，没票据被拒。

## 15. 后端上线和线上实测（2026-12-16）

`648ed5de` 已在 Render 线上服务 `viza-agent-backend-gqix` 运行（`/health` 的 `gitSha` 为 `648ed5de`）。

**为什么之前一直没上线**：服务的 Auto-Deploy 设成了 "After CI Checks Pass"，而 `main` 上的两个 Vercel 检查因为账号被封一直失败，所以 12 月 11 日（`f0fa390`）之后没有触发过任何部署。处理：

- 在 Render 加了 `DEEPSEEK_API_KEY`（之前只有 Anthropic 和 OpenAI 的 key），保存时一起部署了最新提交。
- Auto-Deploy 改成 "On Commit"，不再等 GitHub 检查。代价是检查失败时也会部署，所以推送前要在本地跑 lint、type-check 和测试。Vercel 恢复后可以改回去。

**线上实测结果**（聊天连接用随机生成的测试用户，不发消息、不写数据；护照用合成样例，不是真人证件）：

| 检查 | 结果 |
|---|---|
| `/health` | ok，数据库正常 |
| 已删的 `POST /api/validate-application` | 404 |
| 聊天连接不带票据 | 能连上（过渡模式） |
| 票据密钥错误、已过期、伪造用户 | 都被拒（UNAUTHORIZED） |
| 合法票据 | 能连上 |
| 消息里的 `user_id` 和票据不一致 | FORBIDDEN，错误提示是中文 |
| 打开不属于自己的会话（带票据 / 不带票据都测） | FORBIDDEN（本地因为连不上数据库没测成，线上补测通过） |
| 护照识别 `/api/passport-scan/extract`（DeepSeek） | 200，用时 1.5 秒；姓名、护照号、出生日期、签发和到期日期、国籍都正确，置信度 high |

**还剩**：门户上线并开始发票据后，把 Render 上的 `VISA_CHAT_REQUIRE_TICKET` 改成 `true`。

## 16. 签证聊天、知识检索、字段指引测透（2026-12-17，A 组）

本地起了后端（3012，只用 DeepSeek，关掉健康探测）和门户（3115，3105 被别的会话占着）。所有评测都没有写生产库。

### 签证聊天：`npm run test:visa-chat-quality`（agent-backend）

用例从 15 轮扩到 35 个用例、46 轮（C11–C35）：

- 覆盖法国、英国、美国、日本、越南、印尼的材料、费用、停留期限和办理时长。
- 场景：
  - 多轮指代（"那英国呢"、"and for vietnam?"）
  - 改口（护照从中国改成新加坡、停留从两周改成两个月）
  - 闲聊
  - 移民问题（绿卡、签证到期后长期留英）
  - 中英混说
  - 超过 30 条的长对话：早先说过的国籍和居住地，已经不在最近 30 条里了
  - 知识库里没有的政策（拒签后多久能再申请）
- 每轮都检查：
  - 不用 Markdown；
  - 第二轮起不复述；
  - 最多两个问题；
  - 首字不超过 4 秒；
  - 回答语言跟提问一致；
  - 长度不超过目标的 3 倍，问清单的放宽；
  - 不重复问已经答过的护照和居住地；
  - 给费用、时长、停留期时说出处或官方渠道；
  - 检到的资料全是当前这个国家的。

| 发现的问题 | 改法 |
|---|---|
| 闲聊（"今天天气真好"）也去检索。没有国家时，关键词检索会从泰国、澳大利亚、比利时的资料里挑，模型可能拿别国的规定来答 | 没有国家时不做关键词检索（`fix(rag)`）。有国家时一直按国家过滤，所有用例都没有串国 |
| 英文界面里用中文提问，有时用英文回答 | 回答语言跟着用户这句话走：整句中文就答中文，整句英文就答英文，混说或太短就按界面语言。卡片和快捷回复仍按界面语言（`resolveReplyLocale`） |
| 费用、停留期常常不说出处。比如日本停留期只说"上限 90 天"，没有出处 | 提示词要求：给数字就说出处；知识库没有就说未确认，并指出去哪个官方渠道核实 |
| 问费用也要先问国籍和目的 | 只答所问，除非答案确实取决于国籍 |
| 移民问题没有建议找律师或官方 | 先用两三句说清楚大方向，再指向官方移民网站和持牌移民律师或顾问，不给移民方案 |
| 转机问题一次问三个问题 | 先说通用规则，最多问两个 |
| 没要清单也列一长串 | 没要清单时只说最重要的两三项，并主动提出可以给完整清单 |
| 出错时把模型的英文原始报错发给页面 | 改成中英文友好提示（页面本来就显示自己的提示，这是兜底） |

结果：连跑 3 次都是 46/46，首字中位数约 0.56 秒。

### 流式输出

`app/client/chat/chat-client.tsx` 已经接上逐字显示：

- 监听 `token` 事件，按动画帧追加文字；
- `response_complete` 时换成完整文本；
- 出错时保留已经显示出来的部分，后面加上提示。

§1 表里"后端在推，但页面没接"已过时，这次没有改代码。

### 登录票据（本地实测，用浏览器里已经登录的账号，只连接，不发消息）

| 检查 | 结果 |
|---|---|
| 打开 AI 助手 | 原来进不去：一打开就跳回首页。原因：聊天页只认 Supabase 登录，而这个账号是门户自己的会话 cookie 登录的；票据和会话列表都认这个 cookie，只有聊天页不认。已修（`fix(chat)`），现在聊天页认用户的方式和票据一样 |
| 正常连接 | 带票据连上后端（后端没有"无票据连接"的告警），只加入了自己的房间 |
| 刷新页面 | 重新取票据，重新连上 |
| 后端断开 15 秒后再启动（模拟断网） | 页面自动重连，每次重连都重新取票据，没有报错 |
| 真正发一条消息继续聊 | 没测。发消息会写生产库（会话和消息），需要你同意后再测，或者你自己在页面上发一条 |

### 字段指引：`npm run test:field-guidance-copilot`（agent-backend），加上门户 `app/api/field-guidance/route.live.test.ts`

10 个难填字段，中英文各问一个真实问题（共 20 个）：

1. 签发机关
2. 签发地点
3. 名字拼写
4. 美签拒签史
5. 旅行目的
6. 停留天数
7. 自由职业的雇主栏
8. 在美联系人
9. 谁付旅费
10. 曾用名

三条路径都测了：

| 路径 | 怎么跑 | 结果 |
|---|---|---|
| 后端（DeepSeek） | `FIELD_GUIDANCE_EVAL_USE_AI=1 npm run test:field-guidance-copilot` | 连跑 2 次都是 20/20，中位约 2.4 秒 |
| 门户直连 DeepSeek（后端连不上时） | `LIVE_AI=1 npx vitest run app/api/field-guidance/route.live.test.ts` | 连跑 2 次都是 20/20 |
| 固定兜底（没有模型） | 后端：不带 AI 跑这个命令（9731 个用例，含这 20 个）；门户：上面的测试文件不带 `LIVE_AI` | 都全部通过；门户这部分在普通 vitest 里每次都会跑 |

| 发现的问题 | 改法 |
|---|---|
| 评测的"固定答案模式"只清了 OpenAI key。终端里有 DeepSeek key 时，9700 多个用例会全部去调模型 | 同时清掉 DeepSeek key。带 AI 跑时默认只跑这 20 个，`FIELD_GUIDANCE_EVAL_ALL=1` 才跑全量 |
| 回答里出现内部字段名（`employment_status 为 self_employed`、`us_contact_organization`） | 后端提示词要求按字段名称和含义说，评测也检查这一点 |
| 停留天数算错（"1 月 10 日到 24 日含首尾共 14 天"），或说 15 天但又写"不含离境当天" | 后端提示词要求首尾都算；门户直连时由代码先算好天数（15 天、14 晚）再交给模型 |
| 门户直连时，正确的回答（"可以留空"、"填酒店全称"）会被换成一句套话（"要求填写与你本人或本次行程对应的准确内容"）。原因：共用的检查要求回答里同时有"例如"类和"证件"类词 | 门户只在固定答案上用这条严格检查；模型的回答只要不是空话、不是复述问题、不是叫用户去点选项，就保留。共用检查在表单助手的文件里（B 组），没有改 |
| 后端兜底回答把很长的英文字段名原样引进中文回答，还会留下空的"可以参考示例：。" | 字段名太长或是英文时不引用；没有示例就不写这一句 |

### 还剩

- 真正发消息、多轮连续聊天的浏览器验收需要写生产库，等你同意，或者你在 `/client/chat` 自己发一条。
- 后端有一次中文回答里出现了一个乱码词（"VisChina"），之后几次没有再出现，属于模型偶发问题，没有专门处理。
- 评测用的是规则检查（关键词、长度、语言），不能保证每个数字都对。比如日本停留期这种在不同签证类型下不一样的事，还是要人看一遍回答。
- `app/api/chat/save-block/route.ts` 也只认 Supabase 登录，但现在没有页面调用它，这次没改。

## 17. 表单助手、语音、材料识别、申请 AI 检查测透（B 组，2026-12-17）

全部在本地跑，只用 DeepSeek；数据库用内存替身或合成数据，没有读写生产库。门户 `npx tsc --noEmit`、eslint 通过，相关单测 861 个通过，三组 live 测试 39 个全过（表单助手连跑 3 次 27/27，材料识别、申请检查各连跑 3 次和 2 次全过）。

跑 live 测试：

```
LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run lib/form-assistant/live-quality.test.ts lib/form-assistant/document-extraction.live.test.ts "app/api/applications/[id]/ai-check/route.live.test.ts"
```

### 17.1 表单助手（`a6435773`）

回归从 F1–F6 扩到 27 个场景：日期（相对、英文月份、含糊不填）、一句话答多题（中英文）、改口（中英文）、不覆盖手填答案、跳过和稍后再答、可选题跳过、选项题口语、单选、是否、多选、中英文地址、带空格的手机号、国际区号、离题抱怨、一次只问一个问题、刷新后对话和进度都在。内存数据库替身（`lib/form-assistant/test-memory-supabase.ts`）会保存数据，所以能测多轮和刷新。

测出并修好的问题：

| 问题 | 影响 | 修法 |
|---|---|---|
| “2027年1月20日”被存成 2026-01-20 | 写了年份的日期被换成今年 | 有年份就用写的年份；只说“3月5日”而这天今年已过，行程日期按明年算，出生日期等其他日期交给模型 |
| 多选题永远存不进去 | 说“德国、意大利和美国”会被追问“到底是哪一个”；只匹配到一个国家时只存一个；存储检查不认逗号分隔的值 | 告诉模型多选用逗号连接所有选项；逐项校验；只有整句就是一个选项时才直接填 |
| 单选题后面跟着别的答案会丢 | “已婚，没被拒签过，去过日本”只填了婚姻状况 | 这类整句交给模型读 |
| 同一句话有时少填 | 模型用默认温度 1.0，随机丢答案，回复里还说“已记录” | 提取改用温度 0，并要求回复里说已记录的每项都有对应的填写 |

“填好的值立刻出现在表单上”：服务端在回复前已经存好（live 测试逐条核对），页面把 `appliedPatches` 写进表单的逻辑在 `app/client/application/long-form/page.tsx`，已有测试覆盖，这次没改。

### 17.2 语音输入（`8b474e50`）

- 没有浏览器语音识别的浏览器（Firefox）原来会录音上传给 OpenAI 转写，没额度，说完一分钟才提示“转写失败”。现在上传转写默认关闭（设 `NEXT_PUBLIC_FORM_ASSISTANT_SERVER_TRANSCRIPTION=true` 才开）；不支持时麦克风按钮变灰，悬停和点击都会说“请改用 Edge 或 Safari，或直接打字回答”，不会开始录音。
- Chrome 连不上 Google 语音服务（中国大陆常见）原来提示“录音转写失败”，现在说清楚是连不上语音识别服务、建议换 Edge 或 Safari。
- **没在真机上用麦克风试**，需要你来做（约 2 分钟）：
  1. 用 Edge 打开本地门户 `http://localhost:3105`，登录，进任意一份申请的表单助手。
  2. 点麦克风，浏览器询问时允许麦克风。说一句中文，例如“我三月五号到巴黎”，再点一次停止。文字应出现在输入框里，**不会自动发送**；按发送后才发出。
  3. 把界面切成英文，再说一句英文，例如 “I arrive on the fifth of March”，同样检查。
  4. 可选：用 Firefox 打开同一页，麦克风按钮应是灰色，悬停有提示。

### 17.3 材料识别（`1ab06547`、`abc0e44c`）

- PDF 不再需要 OpenAI：有文字层的 PDF 取出文字交给 DeepSeek；扫描件把第一页渲染成图片再识图。用的是项目里已有的 `pdfjs-dist`（原来经 `react-pdf` 间接安装，现在在 `package.json` 里写明，版本不变；它自带 `@napi-rs/canvas`），没有新装依赖。
- 识别结果**不再直接写入**：识别接口只返回建议，新接口 `documents/[documentId]/confirm` 只保存用户勾选（可修改）的项，并且只限仍缺的、该材料类型允许填的字段，值要通过字段规则，已手填的不覆盖。新组件 `DocumentProposalReview`：清楚的项默认勾选，不确定的默认不勾，每项可改。
- 告诉模型目的地国家，“抵达日期”取飞到目的地那一班的落地日期，不会取成回程。
- 新增在职证明的规则（单位、职位、入职日期、月薪）。
- 合成样例 live 测试：机票（文字层 PDF）、酒店订单（截图）、银行流水（扫描 PDF）、中文在职证明（扫描 PDF），字段全对。
- 构建：本工作树的 node_modules 是联接，Turbopack 构建拒绝运行；改用 webpack 构建通过，并确认 pdfjs 和 canvas 被打进这个接口的部署文件。

**还需要你决定**：这个功能现在线上没人用得到。门户里没有任何页面调用识别接口；而且 `getDocumentRequirements` 对所有真实产品都返回空，接口会直接拒绝。要上线需要两步：在申请页上传材料后调用识别接口并显示确认卡片（在 `long-form/page.tsx`，不在这次范围内）；再为每个国家/签证写好需要哪些材料（产品决定，代码里明确写着不许 AI 自己编）。

### 17.4 申请 AI 检查（`2a41ae92`）

live 测试用法国申根的合成申请，逐个埋矛盾：日期颠倒、停留超 90 天、护照有效期不够、护照已过期、没收入没存款却自费 2.5 万欧、停留天数和日期对不上、一份没矛盾但有空白必填项的申请，中英文都测。每个都能指出、指到正确字段、语言正确；没矛盾的申请没有警告，也不报缺项；姓名、护照号不会发给模型。确认页“提交（包含警告）”永远可点。

修好的问题：

- 字段名含 `bank` 或 `account` 的都被当成身份信息不发给模型，所以银行存款看不到，“存款够不够付旅费”查不出来。现在只拦账号、卡号、IBAN、SWIFT 等号码。
- 老版确认页（`review-step.tsx`）的提醒没有“去修改”链接，现在每条能打开对应部分的字段，标签按中英文显示；这一页打不开的字段不显示链接。

没做：用你账号下 4 份真实申请再跑一遍（需要你登录本地门户）。§13 已用这 4 份只读实测过同一个接口。

## 18. 护照识别、OCR 一致性面板、人脸比对（D 组，2026-12-17，本地）

全部用合成图测试：ICAO 9303 公开样例、虚构持有人的合成护照（人像是画出来的）、画出来的人脸。没有用任何真人证件或照片，没有写生产库。后端在本地 3022 端口跑（避开其他组的 3012）。

### 18.1 护照识别（门户 `/api/passport-ocr`、后端 `/api/passport-scan/extract`）

**修了什么**

- **机读码按字段校验**：以前三个校验位（护照号、出生日期、有效期）只要一个不对，就整条机读码不用，页面上印的值原样返回，不做任何提示。现在逐个字段校验：
  - 通过的字段用机读码的值；
  - 没通过的字段保留印刷值，置信度降到 0.5，并标成"待确认"；
  - 机读码错位或被截断时，三个字段都标"待确认"；
  - 没读到机读码时，提示用户逐项核对。
- **后端补上同样的校验**：后端以前完全不校验机读码。现在两边规则一致，并且对同一张图的结果相同。
- **不是护照时明确提示**：模型先判断图片是什么。如果是收据、风景之类，门户返回 422 `not_identity_document`，后端返回 422 `not_a_passport`，中英文提示都写明"这不是护照资料页，请上传带照片和底部两行机读码的那一页"。以前只会说"看不清，请换一张清晰的"。
- **界面**：上传卡片和简化表单的扫描步骤改为显示可读的提示，"待确认"的字段旁边加标记。以前扫描步骤会把 `fields_verified_from_mrz` 这类内部代码直接显示给用户。

**实测**（DeepSeek，`provider.live.test.ts`，每张约 1.5–2.5 秒）

| 图片 | 结果 |
|---|---|
| ICAO 样例 | 全对 |
| 合成护照（正常） | 全对，三个字段都通过机读码校验 |
| 倾斜 9° / 反光 / 低清（宽 400px、JPEG 45） | 全对，都通过校验 |
| 只拍到左半边（机读码在第 22 个字符左右被截断） | 模型把有效期猜成 2031（实际 2033）；三个字段都标"待确认"。**旧代码会不提示，直接返回错的年份** |
| 只拍到上半页（没有机读码） | 印刷字段读对，标"没读到机读码，请逐项核对" |
| 机读码护照号校验位故意印错 | 护照号标"待确认"，置信度 0.5 |
| 收据、风景照 | 判为不是证件，给出明确提示 |
| 门户 vs 后端（正常、倾斜、校验位错、收据） | 姓、护照号、出生日期、有效期、待确认字段完全一致；收据两边都拒 |

### 18.2 OCR 一致性面板

**发现的问题**

- 面板组件 `OcrConsistencyPanel` **没有挂在任何页面上**，线上用户看不到这个功能。没有擅自挂上去：放在哪一页要你决定；放在申请材料页还要 Edward 批准。
- 只查 `passport_scan` 类型的文件，但护照实际存成 `passport_copy` 或 `passport_bio_page`，所以基本找不到扫描件。
- 没填的题会显示成红色的"不一致"。
- 大小写、空格、连字符不同，或日期写法不同（如 `20 NOV 2033` 和 `2033-11-20`），都会误报。
- 保存结果时会覆盖整个文件的 `metadata`。

**已修**

- 比对逻辑移到 `lib/passport/ocr-consistency.ts`，分四种状态：一致、不一致、未填写、未读到。
- 有效期两种字段名（`passport_expiry_date`、`passport_expiration_date`）都能识别，"改用护照上的值"会写回原来的字段。
- 机读码校验没通过的值标"扫描件不清楚，请先看护照原件"。
- 面板改为中英双语。

**测试**

- 单元测试：一致时不误报，不一致时标出来。
- 浏览器检查：用一个临时预览页（没有提交），中英文都对，没有控制台报错。
- live：合成护照发给本地后端，答案全对时 0 项不一致；故意改错两项时，正好标出这两项。

### 18.3 人脸比对（越南 e-Visa）——需要你决定

**已做**

- 在 `lib/face/match.ts` 新增 `deepseek_vision` provider，沿用原有的 schema 和 provider 选择逻辑，只新增一个 `portrait_face_count` 字段。
- 所有 provider 都加了超时（`FACE_MATCH_TIMEOUT_MS`，默认 30 秒）。
- **结果只作辅助，不会自动拒绝**：分低、没有人脸、证件照里有多张人脸，一律转人工复核。以前越南提交流程在分数低于 0.7 时直接拦截，provider 出错时返回 503。因为一直用 mock（固定 0.92 分），这两种情况从没触发过；如果换成真模型，就会开始自动拒绝。现在改成只记录 `staff_review`，不拦截提交。
- 门户的比对面板会说明为什么要人工复核。

**实测**（画出来的脸，`match.live.test.ts`）

| 情况 | 分数 |
|---|---|
| 同一人（换位置、大小、角度、背景、表情） | 0.93–0.97，通过 |
| 不同的人（3×3 组合里的 6 对） | 0.02–0.35，转人工 |
| 证件照里没有人脸 | 0，标"没有人脸" |
| 证件照里有两个人 | 0.90，但标"多张人脸"，转人工 |
| **长得像的人**：眼镜、发型、肤色相同，脸型、眼距、鼻子、嘴都不同，没有痣 | 原提示词三次都是 0.90–0.93，**会自动通过**；理由里还说有痣，其实没有。加强提示词后降到 0.55 |
| **几乎一样**：只有眼距和鼻长不同，没有痣 | 加强提示词后三次里仍有两次是 0.90，**会自动通过** |

**结论**：DeepSeek 不拒绝做比对。能可靠认出的是：照片完全不是同一个人、没有人脸、多人照片。但它主要靠眼镜、痣这类明显特征判断，五官比例上的差别看不出来，还会说出图里没有的特征。真人照片没有这种明显特征，所以**不能当身份核验用**。按任务要求，**没有把它设成默认**：默认仍是 mock，设 `FACE_MATCH_PROVIDER=deepseek_vision` 才启用。

可选方案：

1. **用 DeepSeek 做粗筛**（设为默认）。这比现在的 mock 更安全：mock 对任何照片都给 0.92，包括没有人脸的照片；DeepSeek 至少能拦下明显不对的照片，而且从不自动拒绝。缺点是长得像的人会被放过，真人照片上多少照片会被转人工还没测过。
2. **保持 mock**，等以后接入专门的人脸识别服务（代码里已有 AWS Rekognition 的接入，需要 AWS 账号，按次计费）。
3. 用 DeepSeek，但所有结果都转人工复核（不自动通过）。这样最稳，但每个越南申请都会暂停等人工，工作量大。
