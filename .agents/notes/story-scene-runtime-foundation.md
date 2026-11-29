# Scene Runtime 基础运行

故事树通过既有直接演绎回调传递场景身份。Scene Runtime 重读已保存的设置和故事任务，领取后由 Harness 启动独立场景导演。一次领取与退出记录复用版本化运行步骤存储，并以导演 Session ID 关联独立的 JSONL 上下文。领取后中断的场景保留记录供核查，后续恢复阶段再接入重新取得执行权的策略。

Agent Loop 返回只能确认本次导演运行已退出，场景结算继续需要业务证据。正式运行切换时使用[迁移边界](../../docs/workflows/story-workflow/story-workflow-scene-runtime-architecture.md)约定的场景执行范围。

测试编译通过。[场景运行测试](../../src/story-workflow/tests/scene-runtime.test.ts)三项通过，验证故事树启动、会话隔离、重复领取拒绝、取消、失败和既有结算保护。正式故事运行与场景回归十二项通过。
