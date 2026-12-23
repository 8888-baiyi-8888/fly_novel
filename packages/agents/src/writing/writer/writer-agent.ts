import type { BaseLanguageModel } from "@langchain/core/language_models/base";
import { BaseAgent } from "../../shared/runtime/base-agent.js";
import { systemPrompt } from "./system-prompt.js";

export interface WriterAgentOptions {
  /** 应用创建的模型实例，包含模型选择与 API 凭据配置。 */
  readonly model: BaseLanguageModel;
}

/** 将已确认的事件与角色表现组织为正文草稿。 */
export class WriterAgent extends BaseAgent {
  public constructor(options: WriterAgentOptions) {
    super({ model: options.model, systemPrompt });
  }

  /** 根据调用方提供的写作材料生成正文草稿。 */
  public async generate(content: string) {
    return this.invoke(content);
  }
}
