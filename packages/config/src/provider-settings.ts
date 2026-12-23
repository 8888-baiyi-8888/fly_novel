/** 与运行时共用的模型连接字段校验。供应商可保留自身的附加字段。 */
export function parseProviderSettings(config: unknown, provider: string) {
  if (typeof config !== 'object' || config === null ||
    !('baseURL' in config) || typeof config.baseURL !== 'string' || !config.baseURL.trim() ||
    !('model' in config) || typeof config.model !== 'string' || !config.model.trim() ||
    !('credentialRef' in config) || typeof config.credentialRef !== 'string' || !config.credentialRef.trim()) {
    throw new Error('供应商 ' + provider + ' 必须配置非空 baseURL、model 和 credentialRef')
  }
  const baseURL = config.baseURL.trim()
  let url: URL
  try { url = new URL(baseURL) }
  catch { throw new Error('baseURL 必须是有效的 HTTP(S) URL') }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('baseURL 必须使用 HTTP(S)，且不能包含凭据、查询参数或片段')
  }
  return { config, baseURL, model: config.model.trim(), credentialRef: config.credentialRef.trim() }
}
