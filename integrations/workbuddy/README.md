# 律伴 WorkBuddy 连接器

这台电脑已完成安装、信任和启用。WorkBuddy MCP 管理界面中的 `lvban-lawyer` 显示绿灯、16/16 个工具；已有 miora 服务保留。截图：`../../qa/workbuddy-connected.png`。

## 调用示例

- 用律伴查看关注公司和每日检查状态。
- 用律伴列出天邦食品股份有限公司的公开记录，保留官网链接。
- 用律伴建立“某公司合同争议”案件，委托人为某公司。
- 用律伴记录这个案件今天上午10点的客户沟通，内容为已核对证据清单。
- 用律伴提醒我2026年10月12日下午3点回访客户，提前30分钟提醒。

案件、事件、待办、已导入材料检索、关注公司、公开记录、手动检查、DeepSeek 摘要和打开桌面页面共16个工具。事件和提醒须核对完整时间；法定期限由律师确定。公开记录范围与来源状态会返回，失败不等于无诉讼。

## 工作方式与数据

WorkBuddy 以 stdio 启动随包 Node 运行时及 `server.mjs`。连接器通过本机 Windows 命名管道与律伴通信，不开放网络监听端口；每次桌面启动生成随机连接凭证。桌面未运行时，首次工具调用会尝试启动它。

律伴使用 `%APPDATA%/Lvban` 的现有数据库，不创建第二份业务数据。Windows 通知和每日09:00检查由律伴托盘执行，WorkBuddy 退出后仍可运行；关机、休眠或退出律伴时不能保证准时弹出，启动/唤醒后补查。

MCP 配置没有 API 密钥。DeepSeek 凭证继续由桌面应用加密管理，连接器不读取它。工具返回的案件信息、材料片段及公开记录进入 WorkBuddy 的当前对话，由其当前模型处理。

## 重装与迁移

在项目根目录安装桌面依赖并准备便携 EXE 后，执行：

```powershell
Set-Location integrations/workbuddy
pnpm install --ignore-scripts --config.node-linker=hoisted
Set-Location ../..
node scripts/install-workbuddy.cjs
```

安装器将运行时、服务端与依赖复制到 `release/Lvban-WorkBuddy-MCP`，合并用户级 `%USERPROFILE%/.workbuddy/mcp.json`，已有配置先备份。同名配置不同会停止，避免覆盖用户设置。路径为本机绝对路径，迁移后重新运行。

WorkBuddy 5.7.7：进入“专家·技能·连接器 → 连接器 → 自定义连接器 → 添加 MCP”，检查配置，保存并返回列表；首次需要点击“信任”、开启开关，等待绿灯。如果安装前 WorkBuddy 已打开，单纯写配置文件未必即时刷新，需要在编辑器保存一次。

官方参考：[WorkBuddy MCP 指南](https://www.workbuddy.ai/docs/zh/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide)、[官方 MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk)。

## 验证

```powershell
node --test integrations/workbuddy/tests/bridge.test.mjs
node integrations/workbuddy/verify-live.mjs
```

前者在独立临时数据中验证真实 stdio 握手、16个工具、案件/事件/提醒写入、案件检索隔离、参数边界和连接认证；后者只读取正式应用状态与已有公开记录，结果写入 `qa/workbuddy-mcp-results.json`。不创建正式测试案件，不重复调用付费摘要。
