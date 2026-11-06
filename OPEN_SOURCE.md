# GitHub 开源调研与采用说明

调研日期：2026-10-11。目的是确定可落地的桌面载体、材料处理与模型接入方案，优先实现记录事件和可靠提醒。

| 项目 | 调研结论 | 本版本如何采用 |
| --- | --- | --- |
| [haal-lab/Lawyer-Assistant](https://github.com/haal-lab/Lawyer-Assistant) | MIT；提供律师材料检索、来源展示、本地/远程模型和 Electron 桌面思路。README部分功能与性能指标为上游自述，未逐项验证。 | 参考本地存储、按案件划分材料及可查看来源的产品思路；未复制上游业务代码，未依赖其重型 GPU 栈。 |
| [ollama/ollama](https://github.com/ollama/ollama) | MIT；提供本地模型运行及 HTTP 接口。 | 集成 `/api/chat`，不附带模型或 Ollama 二进制，不自动安装模型。 |
| [electron/electron](https://github.com/electron/electron) | MIT；支持 Windows 桌面窗口、托盘、系统通知及登录启动。 | 实际桌面运行时 44.7.0。渲染进程启用 sandbox、contextIsolation，禁用 Node 集成，IPC限制来源及操作。 |
| [mwilliamson/mammoth.js](https://github.com/mwilliamson/mammoth.js) | BSD-2-Clause；从 DOCX 提取原始文本。 | 实际依赖 1.13.0，使用 `extractRawText`，不渲染材料内嵌 HTML。 |
| [mehmet-kozan/pdf-parse](https://github.com/mehmet-kozan/pdf-parse) | Apache-2.0；基于 PDF.js 解析 PDF。 | 实际依赖 2.4.5，按页提取文字；禁用动态 eval，不含 OCR。 |
| [cheeriojs/cheerio](https://github.com/cheeriojs/cheerio) | MIT；服务器侧解析 HTML。 | 1.2.0，使用 slim HTML 解析入口读取官方公开查询列表和正文，移除脚本后展示纯文本，不执行网页脚本。 |
| [modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk) | MIT；官方 MCP 服务端与客户端 SDK，支持 stdio。 | WorkBuddy 本地连接采用 `@modelcontextprotocol/server` 2.3.1；使用官方客户端进行真实握手与工具调用验证。 |
| [PriyamKeshri/Ai-Legal-Assistant](https://github.com/PriyamKeshri/Ai-Legal-Assistant) | 搜索发现的本地法律材料问答项目，有分块检索与页码引用思路。 | 调研参考，没有复制或引入代码，不对其部署与性能作验证承诺。 |

没有直接套用这些项目的法域结论或法律语料。中国大陆案件字段、事件记录、提醒状态、备份、中文规则模式和审核草稿流程在本项目中实现。

1.1版新增法院公告和破产重整公开信息每日抓取及DeepSeek摘要。1.2版使用已有Cheerio依赖实现可配置HTML、RSS / Atom读取及JSON字段映射，独立实现网站管理、公司资料和来源关联，无新增第三方运行依赖。当前不包含向量数据库、OCR、多人协作、云同步、实时法条检索、需登录网站的自动查询或外部消息发送。
