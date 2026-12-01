# Scene Tools

## 仓库结构

- `call-scene-character.ts`：提交角色调用并关联导演会话中的工具调用位置。
- `plan-scene-continuation.ts`：提交剩余安排及下一场设置。
- `request-scene-assistance.ts`：发起局限于当前场景的上级协助请求。

工具接收应用装配的场景能力，授权、写入及结算由所属业务层核对。
