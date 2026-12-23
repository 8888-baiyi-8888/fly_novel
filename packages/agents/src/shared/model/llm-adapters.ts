import { DeepSeekAdapter } from '@fly-novel/llm';
import { OpenAICompatibleAdapter } from '@fly-novel/llm';
import type { LlmAdapter } from '@fly-novel/llm';

interface AdapterConnection {
  readonly baseURL: string;
  readonly apiKey: string;
  readonly requestTimeoutMs?: number;
}

/** 工厂只负责供应商专有选项与实例创建；公共配置和解密由应用入口处理。 */
type AdapterFactory = (connection: AdapterConnection, config: object) => LlmAdapter;

const factories: Readonly<Record<string, AdapterFactory>> = {
  deepseek(connection, config) {
    const thinking = 'thinking' in config ? config.thinking : undefined;
    if (thinking !== undefined && thinking !== 'enabled' && thinking !== 'disabled') {
      throw new Error('deepseek.thinking 必须为 enabled 或 disabled');
    }
    const requestTimeoutMs = 'requestTimeoutMs' in config ? config.requestTimeoutMs : connection.requestTimeoutMs;
    if (requestTimeoutMs !== undefined && typeof requestTimeoutMs !== 'number') throw new Error('deepseek.requestTimeoutMs 必须是毫秒数');
    return new DeepSeekAdapter({ ...connection, thinking, requestTimeoutMs });
  },
  qwen(connection, config) {
    const responseFormat = 'responseFormat' in config ? config.responseFormat : undefined;
    if (responseFormat !== undefined && responseFormat !== 'json_object') {
      throw new Error('qwen.responseFormat 必须为 json_object 或省略');
    }
    return new OpenAICompatibleAdapter({ ...connection, responseFormat });
  },
};

/** 根据供应商标识取得工厂；未注册时立即失败，不读取或解密凭据。 */
export function getAdapterFactory(provider: string): AdapterFactory {
  if (!provider || !Object.hasOwn(factories, provider)) {
    throw new Error(`未注册供应商适配器：${provider}`);
  }
  return factories[provider];
}

export function registeredModelProviders(): string[] {
  return Object.keys(factories)
}
