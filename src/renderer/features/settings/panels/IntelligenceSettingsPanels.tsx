import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { byokKeychain, type BYOKProvider } from '../../../lib/byok-keychain';
import {
  codexSubscription,
  isCodexLoginActive,
  type CodexSubscriptionStatus,
} from '../../../lib/codex-subscription';
import { testByokProviderConnection } from '../../../lib/ai/test-provider-connection';
import { readEnvApiKey } from '../../../lib/ai/credentials/env';
import { events } from '../../../lib/events';
import { customApi } from '../../../lib/ai/custom-api';
import { loadOpenAIProviders } from '../../../lib/ai/client/providers/provider-code';
import { isCustomApiModel } from '../../../lib/agent/runtime/agent-provider-contract';
import { getPlatformRuntime } from '../../../platform/runtime';
import { useSettingsStore } from '../../../store/settings-store';
import {
  SettingsButton,
  SettingsField,
  SettingsPanelHeader,
  SettingsSectionHeader,
  type SettingsRegisterRef,
} from '../SettingsPrimitives';
import { BrushIcon } from '../../../components/ui/BrushIcon';

/**
 * One way to reach a model or a transcriber: a flat row (components.md,
 * provider connection row): a seal, solid while connected and hollow while
 * not, the name, where the credential comes from in index type, the
 * description, and the actions on a line below.
 */
function ProviderShell({
  name,
  desc,
  live,
  source,
  detail,
  actions,
}: {
  name: string;
  desc: string;
  live: boolean;
  /** Where the credential comes from (Keychain, .ENV (DEV), not connected). */
  source: string;
  /** A line between the description and the actions (a device code). */
  detail?: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className="set-provider-line">
      {/* The chapter's round seal; hollow like a chapter not yet begun. */}
      <span
        className={`set-provider-line__seal kind-mark kind-mark--chapter${live ? '' : ' kind-mark--hollow'}`}
        style={{ '--sand-c': 'hsl(var(--ink-2))' } as CSSProperties}
        aria-hidden="true"
      >
        <i className="sand sand--blob-2" />
      </span>
      <span className="set-provider-line__name">{name}</span>
      <span className="set-provider-line__source">{source}</span>
      <div className="set-provider-line__desc">{desc}</div>
      {detail && <div className="set-provider-line__row">{detail}</div>}
      {actions && <div className="set-provider-line__row">{actions}</div>}
    </div>
  );
}

/** A connection test's answer, or a sign-in failure. */
function ProviderResult({ tone, children }: { tone: 'ok' | 'error' | 'muted'; children: ReactNode }) {
  return (
    <span className={`set-provider-result${tone === 'error' ? ' set-provider-result--error' : ''}`}>
      {tone !== 'muted' && <BrushIcon name={tone === 'ok' ? 'check' : 'status-stopped'} size={13} />}
      {children}
    </span>
  );
}

function KeyField({ name, value, onChange }: { name: string; value: string; onChange: (next: string) => void }) {
  const { t } = useTranslation();
  return (
    <SettingsField
      mono
      small
      style={{ width: 250 }}
      placeholder={t('settings.byokProvider.keyPlaceholder')}
      type="password"
      autoComplete="off"
      aria-label={`${name} API Key`}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      autoFocus
    />
  );
}

function ProviderRow({
  credentialsActive,
  provider,
  name,
  desc,
}: {
  credentialsActive: boolean;
  provider: BYOKProvider;
  name: string;
  desc: string;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [connected, setConnected] = useState(false);
  // A development key handed to the dev server (scripts/dev-agent-keys.mjs)
  // counts as connected; it is read before the keychain, like the Agent does.
  const envKey = Boolean(readEnvApiKey(provider));
  const live = connected || envKey;
  const [loading, setLoading] = useState(true);
  const agentProvider = useSettingsStore((state) => state.agentProvider);
  const agentModel = useSettingsStore((state) => state.agentModel);

  // Settings needs existence only. On macOS this is an attribute-only native
  // query, so merely scrolling this panel into view never asks to decrypt keys.
  useEffect(() => {
    if (!credentialsActive) return;
    let cancelled = false;
    void byokKeychain
      .has(provider)
      .then((value) => {
        if (!cancelled) setConnected(value);
      })
      .catch(() => {
        if (!cancelled) setConnected(false);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [credentialsActive, provider]);

  const [testState, setTestState] = useState<'idle' | 'testing' | 'ok' | 'fail'>('idle');
  const [testMsg, setTestMsg] = useState('');

  const testConnection = async () => {
    if (!live) return;
    setTestState('testing');
    setTestMsg('');
    try {
      // Test with the model the Agent would use; other providers fall back
      // to their first catalog model.
      await testByokProviderConnection(provider, {
        ...(provider === agentProvider ? { model: agentModel } : {}),
        signal: new AbortController().signal,
      });
      setTestState('ok');
    } catch (error) {
      setTestState('fail');
      setTestMsg(
        (error as { kind?: string })?.kind === 'auth'
          ? t('settings.byokProvider.invalidKey')
          : t('settings.byokProvider.requestFailed'),
      );
    }
  };

  const save = async () => {
    const value = draft.trim();
    if (!value) {
      await byokKeychain.clear(provider);
      setConnected(false);
    } else {
      if (!(await byokKeychain.set(provider, value))) {
        setTestState('fail');
        setTestMsg(t('settings.byokProvider.requestFailed'));
        return;
      }
      setConnected(true);
      if (getPlatformRuntime().isMobile) useSettingsStore.getState().setAgentProvider(provider);
    }
    setDraft('');
    setEditing(false);
    events.emit('byok:keys-changed');
  };

  const disconnect = async () => {
    await byokKeychain.clear(provider);
    setConnected(false);
    events.emit('byok:keys-changed');
  };

  const startEditing = () => {
    setDraft('');
    setEditing(true);
  };
  const keyField = <KeyField name={name} value={draft} onChange={setDraft} />;

  return (
    <ProviderShell
      name={name}
      desc={desc}
      live={live}
      source={live ? (connected ? 'Keychain' : '.ENV (DEV)') : t('settings.byokProvider.notConnected')}
      actions={
        loading ? null : editing ? (
          <>
            {keyField}
            <SettingsButton variant="primary" onClick={save}>
              {t('settings.common.save')}
            </SettingsButton>
            <SettingsButton
              variant="ghost"
              onClick={() => {
                setDraft('');
                setEditing(false);
              }}
            >
              {t('settings.common.cancel')}
            </SettingsButton>
          </>
        ) : live ? (
          <>
            <SettingsButton size="sm" onClick={testConnection} disabled={testState === 'testing'}>
              {testState === 'testing'
                ? t('settings.byokProvider.testing')
                : t('settings.common.test_connection')}
            </SettingsButton>
            <SettingsButton variant="ghost" size="sm" onClick={startEditing}>
              {t('settings.byokProvider.editKey')}
            </SettingsButton>
            {testState === 'ok' && <ProviderResult tone="ok">{t('settings.byokProvider.available')}</ProviderResult>}
            <span style={{ flex: 1 }} />
            {/* An .env key is the dev server's: there is nothing here to disconnect. */}
            {connected && (
              <SettingsButton variant="danger" size="sm" onClick={disconnect}>
                {t('settings.common.disconnect')}
              </SettingsButton>
            )}
          </>
        ) : (
          <SettingsButton variant="primary" size="sm" onClick={startEditing}>
            {t('settings.common.connect')}
          </SettingsButton>
        )
      }
      detail={testState === 'fail' ? <ProviderResult tone="error">{testMsg}</ProviderResult> : undefined}
    />
  );
}

function CustomApiRow({ credentialsActive }: { credentialsActive: boolean }) {
  const { t } = useTranslation();
  const [stored, setStored] = useState(false);
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState('');
  const [key, setKey] = useState('');
  const [manual, setManual] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'saved' | 'tested' | 'failed' | 'listUnavailable' | null>(null);
  const provider = useSettingsStore((state) => state.agentProvider);
  const savedModel = useSettingsStore((state) => state.customApiModel);
  useEffect(() => {
    if (!credentialsActive) return;
    let active = true;
    void customApi.has().then((value) => { if (active) setStored(value); }, () => {});
    return () => { active = false; };
  }, [credentialsActive]);

  const model = manual.trim() || chosen || savedModel;
  const activate = (value: string) => {
    if (!isCustomApiModel(value)) return;
    const settings = useSettingsStore.getState();
    settings.setAgentProvider('custom');
    settings.setAgentModel(value);
    settings.setCustomApiModel(value);
    events.emit('byok:keys-changed');
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setStatus(null);
    try { await work(); } catch { setStatus('failed'); } finally { setBusy(false); }
  };
  const discover = async () => {
    const available = await customApi.models(AbortSignal.timeout(20_000)).catch(() => []);
    setModels(available);
    const first = available.find((id) => !/embed|rerank|audio|speech|image|moderat/i.test(id)) ?? available[0] ?? '';
    setChosen(first);
    return first;
  };
  const save = () => run(async () => {
    if (manual.trim() && !isCustomApiModel(manual.trim())) throw new Error('Invalid model');
    await customApi.save(address, key);
    useSettingsStore.getState().setCustomApiModel('');
    if (provider === 'custom') useSettingsStore.getState().setAgentProvider('deepseek');
    setChosen('');
    setModels([]);
    setKey('');
    setStored(true);
    setEditing(false);
    events.emit('byok:keys-changed');
    const next = manual.trim() || await discover();
    if (next) { activate(next); setStatus('saved'); }
    else setStatus('listUnavailable');
  });
  const test = () => run(async () => {
    if (!isCustomApiModel(model)) throw new Error('Missing model');
    const { OpenAIProvider } = await loadOpenAIProviders();
    const client = new OpenAIProvider({ apiKey: 'native-keychain', transport: customApi.transport() });
    const result = await client.complete({
      model, messages: [{ role: 'user', content: 'Return exactly OK.' }],
      signal: AbortSignal.timeout(30_000),
    });
    if (!result.text?.trim()) throw new Error('Empty response');
    activate(model);
    setStatus('tested');
  });
  return <ProviderShell
    name={t('settings.customApi.name')}
    desc={t('settings.customApi.description')}
    live={stored}
    source={stored ? 'Keychain' : t('settings.byokProvider.notConnected')}
    detail={status && <ProviderResult tone={status === 'failed' || status === 'listUnavailable' ? 'error' : 'ok'}>
      {t(`settings.customApi.${status}`)}
    </ProviderResult>}
    actions={<form className="set-custom-api" onSubmit={(event) => {
      event.preventDefault();
      if (editing) void save();
      else void test();
    }}>
      {editing ? <>
        <SettingsField wide mono type="url" aria-label={t('settings.customApi.address')} placeholder="https://example.com/v1"
          value={address} onChange={(event) => setAddress(event.target.value)} required />
        <KeyField name={t('settings.customApi.name')} value={key} onChange={setKey} />
      </> : null}
      {stored || editing ? <>
        {models.length > 0 && !editing && <select aria-label={t('agentPanel.config.model')} value={chosen}
          onChange={(event) => { setChosen(event.target.value); setManual(''); }}>
          {models.map((id) => <option key={id} value={id}>{id}</option>)}
        </select>}
        <SettingsField wide mono aria-label={t('settings.customApi.model')} placeholder={t('settings.customApi.model')}
          value={manual} onChange={(event) => setManual(event.target.value)} />
      </> : null}
      <div className="set-custom-api__actions">
        {editing ? <>
          <SettingsButton type="submit" disabled={busy || !key.trim()}>{t('settings.common.save')}</SettingsButton>
          <SettingsButton type="button" onClick={() => { setEditing(false); setKey(''); }}>{t('settings.common.cancel')}</SettingsButton>
        </> : <>
          <SettingsButton type="button" disabled={busy} onClick={() => setEditing(true)}>
            {t(stored ? 'settings.customApi.edit' : 'settings.common.connect')}
          </SettingsButton>
          {stored && <>
            <SettingsButton type="submit" disabled={busy || !model}>{t('settings.common.test_connection')}</SettingsButton>
            <SettingsButton type="button" disabled={busy} onClick={() => void run(async () => {
              const first = await discover();
              if (!first) setStatus('listUnavailable');
            })}>{t('settings.customApi.refresh')}</SettingsButton>
            <SettingsButton type="button" disabled={busy} onClick={() => void run(async () => {
              await customApi.clear();
              setStored(false);
              setModels([]);
              setChosen('');
              setManual('');
              useSettingsStore.getState().setCustomApiModel('');
              if (provider === 'custom') useSettingsStore.getState().setAgentProvider('deepseek');
              events.emit('byok:keys-changed');
            })}>{t('settings.common.disconnect')}</SettingsButton>
          </>}
        </>}
      </div>
    </form>}
  />;
}

/**
 * Experimental ChatGPT subscription sign-in for General Agent's `openai-codex`
 * route. Deliberately not a `ProviderRow`: there is no key to paste, the OAuth
 * tokens never reach the renderer, and it must not be treated as a BYOK
 * provider. The row drives the Codex device-code flow and polls native status
 * while an attempt is live.
 */
function ChatGptSubscriptionRow({ credentialsActive }: { credentialsActive: boolean }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<CodexSubscriptionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  useEffect(() => {
    if (!credentialsActive) return;
    let cancelled = false;
    void codexSubscription
      .status()
      .then((value) => {
        if (!cancelled) setStatus(value);
      })
      .catch(() => {
        if (!cancelled) setStatus(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [credentialsActive]);

  const loginActive = isCodexLoginActive(status);
  useEffect(() => {
    if (!loginActive) return;
    const timer = window.setInterval(() => {
      void codexSubscription
        .status()
        .then(setStatus)
        .catch(() => undefined);
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [loginActive]);

  const signIn = async () => {
    setBusy(true);
    setStartError(null);
    try {
      const login = await codexSubscription.startLogin();
      setStatus((current) => ({
        signedIn: current?.signedIn ?? false,
        account: current?.account ?? null,
        login,
      }));
    } catch {
      setStartError(t('settings.codexSubscription.startFailed'));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    await codexSubscription.cancelLogin().catch(() => undefined);
    setStatus(await codexSubscription.status().catch(() => null));
  };

  const signOut = async () => {
    setBusy(true);
    try {
      await codexSubscription.logout();
      setStatus(await codexSubscription.status().catch(() => null));
      events.emit('byok:keys-changed');
    } finally {
      setBusy(false);
    }
  };

  const signedIn = status?.signedIn === true;
  const publishedSignedIn = status?.signedIn;
  useEffect(() => {
    if (publishedSignedIn === undefined) return;
    events.emit('agent:auth-changed');
  }, [publishedSignedIn, status?.account?.accountId, status?.login?.attemptId, status?.login?.phase]);
  const login = status?.login ?? null;
  const account = status?.account ?? null;
  const failureKey = login?.phase === 'failed' ? login.failure ?? 'provider_rejected' : null;
  const accountWord = signedIn
    ? account?.email ?? t('settings.codexSubscription.signedInAs')
    : t('settings.codexSubscription.notSignedIn');
  const codeHint =
    login?.phase === 'exchanging'
      ? t('settings.codexSubscription.exchanging')
      : t('settings.codexSubscription.codeHint');

  return (
    <ProviderShell
      name={t('settings.codexSubscription.name')}
      desc={t('settings.models.providers.openaiCodex')}
      live={signedIn}
      source={signedIn && account?.plan ? `${accountWord} · ${account.plan}` : accountWord}
      detail={
        loginActive && login ? (
          <>
            <span className="set-provider-line__k">{t('settings.codexSubscription.codeLabel')}</span>
            <span className="set-provider-line__code">{login.userCode}</span>
            <BrushIcon name="loader" size={13} className="ui-spin" />
            <span className="set-provider-line__k">{codeHint}</span>
          </>
        ) : null
      }
      actions={
        loading ? null : loginActive && login ? (
          <>
            <SettingsButton variant="primary" size="sm" onClick={() => codexSubscription.openVerification(login)}>
              {t('settings.codexSubscription.openVerification')}
            </SettingsButton>
            <SettingsButton variant="ghost" size="sm" onClick={cancel}>
              {t('settings.common.cancel')}
            </SettingsButton>
          </>
        ) : signedIn ? (
          <>
            <span style={{ flex: 1 }} />
            <SettingsButton variant="danger" size="sm" onClick={signOut} disabled={busy}>
              {t('settings.codexSubscription.signOut')}
            </SettingsButton>
          </>
        ) : (
          <>
            <SettingsButton variant="primary" size="sm" onClick={signIn} disabled={busy}>
              {t('settings.codexSubscription.signIn')}
            </SettingsButton>
            {startError && <ProviderResult tone="error">{startError}</ProviderResult>}
            {failureKey && (
              <ProviderResult tone="error">{t(`settings.codexSubscription.failure.${failureKey}`)}</ProviderResult>
            )}
            {login?.phase === 'cancelled' && (
              <ProviderResult tone="muted">{t('settings.codexSubscription.cancelled')}</ProviderResult>
            )}
          </>
        )
      }
    />
  );
}

/** The only settings surface allowed to create, edit, test or delete AI keys. */
export function ModelsPanel({
  credentialsActive,
  registerRef,
}: {
  credentialsActive: boolean;
  registerRef: SettingsRegisterRef;
}) {
  const { t } = useTranslation();
  const mobile = getPlatformRuntime().isMobile;
  return (
    <section className="set-panel" ref={registerRef} id="models">
      <SettingsPanelHeader
        kicker={t('settings.models.kicker')}
        title={t('settings.models.title')}
        sub={t('settings.models.sub')}
      />
      <div className="set-sec">
        <SettingsSectionHeader title={t('settings.models.credentialsTitle')} hint="BYOK · KEYCHAIN" />
        <p className="set-row__desc">{t('settings.models.credentialsDesc')}</p>
        <ProviderRow
          credentialsActive={credentialsActive}
          provider="deepseek"
          name="DeepSeek"
          desc={mobile ? 'https://api.deepseek.com' : t('settings.models.providers.deepseek')}
        />
        <ProviderRow
          credentialsActive={credentialsActive}
          provider="anthropic"
          name="Anthropic"
          desc={mobile ? 'https://api.anthropic.com' : t('settings.models.providers.anthropic')}
        />
        <ProviderRow
          credentialsActive={credentialsActive}
          provider="openai"
          name="OpenAI"
          desc={mobile ? 'https://api.openai.com/v1' : t('settings.models.providers.openai')}
        />
        {mobile ? <CustomApiRow credentialsActive={credentialsActive} /> : <ChatGptSubscriptionRow credentialsActive={credentialsActive} />}
      </div>
    </section>
  );
}
