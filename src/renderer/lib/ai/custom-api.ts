import { platform } from '../../platform';
import { nativeOpenAIResponse } from '../../platform/tauri';
import { isCustomApiModel, setCustomApiModels } from '../agent/runtime/agent-provider-contract';
import { useSettingsStore } from '../../store/settings-store';

const KEY = 'byok.custom-api';

export function customApiBase(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid HTTPS API address');
  }
  return url.toString().replace(/\/+$/, '');
}

export const customApi = {
  has: async () => Boolean(useSettingsStore.getState().customApiConnectionId) && platform.keychain.has(KEY),
  async save(address: string, apiKey: string): Promise<void> {
    const baseUrl = customApiBase(address);
    const connectionId = crypto.randomUUID();
    if (!apiKey.trim() || !(await platform.keychain.set(KEY, JSON.stringify({ connectionId, baseUrl, apiKey: apiKey.trim() })))) {
      throw new Error('Could not save API credential');
    }
    useSettingsStore.getState().setCustomApiConnectionId(connectionId);
    setCustomApiModels([]);
  },
  async clear(): Promise<void> {
    await platform.keychain.delete(KEY);
    useSettingsStore.getState().setCustomApiConnectionId('');
    setCustomApiModels([]);
  },
  async models(signal = new AbortController().signal): Promise<string[]> {
    const connectionId = useSettingsStore.getState().customApiConnectionId;
    const response = await nativeOpenAIResponse('{}', signal, 'custom_models', connectionId);
    if (!response.ok) throw new Error(`Model list HTTP ${response.status}`);
    const payload = await response.json() as { data?: { id?: unknown }[] };
    const models = Array.isArray(payload?.data)
      ? [...new Set(payload.data.map((item) => item?.id).filter(isCustomApiModel))]
      : [];
    setCustomApiModels(models);
    return models;
  },
  transport() {
    const connectionId = useSettingsStore.getState().customApiConnectionId;
    return (body: string, signal: AbortSignal) => nativeOpenAIResponse(body, signal, 'custom_chat', connectionId);
  },
};
