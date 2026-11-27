# Agent 接口：远程 MCP 与 REST 共用同一领域层

面试方会用自己的 agent 逛这家店，所以陌生 agent 的接入成本必须接近零：贴一个 URL 就能连上。因此同时提供远程 MCP（Streamable HTTP）与文档化 REST；REST 是事实来源，可用 curl 验证并被测试直接调用，MCP 工具只是它的薄封装。两者调用同一层领域服务，价格与库存不出现第二份实现。

## Considered Options

- 只做 REST + OpenAPI：agent 端需要人先写适配代码，等于把接入成本转嫁给对方。
- WebMCP / 语义化 HTML：规范仍是实验草案、强依赖浏览器，外部 agent 支持面不可控。
- MCP stdio 本地包：对方要装 Node、改配置，一次连不上就等于没做。

## Consequences

- 需要处理无状态会话与流式传输，部署目标的选择受此约束。
- 比纯 REST 多约 2–3 小时工时。
