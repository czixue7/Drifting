import { expect, it, vi } from 'vitest';
import { SyncConnectAttemptTable } from '../../schema/drizzle';
import { createWorkspaceProjectionFixture } from '../../services/workspace-projection.test-support';
import { hostedRestoreDependencies } from '../hosted/connect';
import { HostedTransportError } from '../providers/hosted/tauri-transport';
import { declaredBlobBytes, NativeRestoreObjectAccess, restoreCloudSyncGenerations, type RestoreObjectAccess } from './cloud-restore';
import { createLocalObjectRef, type Sha256 } from '../protocol';

it('totals each required blob once from the sizes its package declares', () => {
  const candidate = {
    package: {
      requiredBlobIds: ['sha256:a', 'sha256:b'],
      assets: [
        { blobId: 'sha256:a', sizeBytes: 300 },
        // Two assets may share one immutable blob; it downloads once.
        { blobId: 'sha256:a', sizeBytes: 300 },
        { blobId: 'sha256:b', sizeBytes: 50 },
        // Not required by this snapshot: never downloaded.
        { blobId: 'sha256:c', sizeBytes: 9_000 },
      ],
    },
  } as unknown as Parameters<typeof declaredBlobBytes>[0];
  expect(declaredBlobBytes(candidate)).toBe(350);
});

it.each([
  [new HostedTransportError('provider-unavailable', true), 'provider-unavailable'],
  [new Error('synthetic internal discovery failure'), 'CONNECT-DISCOVERY'],
])('records a safe failure code when connection stops during discovery (%s)', async (cause, code) => {
  const fixture = await createWorkspaceProjectionFixture();
  try {
    const input = {
      db: fixture.db,
      signal: new AbortController().signal,
      account: { accountSubject: 'synthetic', credentialSecretRef: 'hosted.session' },
      dependencies: {
        ...hostedRestoreDependencies(),
        claimAccount: async (credentialSecretRef: string, accountSubject: string) =>
          ({ credentialSecretRef, accountSubject }),
        discovery: { discover: async () => { throw cause; } },
      },
    };
    await expect(restoreCloudSyncGenerations(input)).rejects.toMatchObject({ code, cause });
    expect(await fixture.db.select().from(SyncConnectAttemptTable)).toMatchObject([{ state: 'blocked', errorCode: code }]);
  } finally {
    await fixture.close();
  }
});

it('uses the verified attachment receipt and discards a failed native download', async () => {
  const sourceRef = createLocalObjectRef('syncobj:synthetic-attachment');
  const storedSha256 = `sha256:${'a'.repeat(64)}` as Sha256;
  const discardLocal = vi.fn(async () => {});
  const access = new NativeRestoreObjectAccess({
    stageProtocolBytes: async () => ({ sourceRef, storedSha256, sizeBytes: 0 }),
    readProtocolBytes: vi.fn(),
    stageAssetSource: vi.fn(),
    discardLocal,
  });
  const downloadImmutable = vi.fn()
    .mockResolvedValueOnce({ destinationRef: sourceRef, storedSha256, sizeBytes: 8 })
    .mockRejectedValueOnce(new Error('synthetic attachment download failure'));
  const input = {
    provider: { downloadImmutable },
    remoteObject: { storedSha256, sizeBytes: 12, objectId: 'object' },
    generation: {},
    transferId: 'synthetic',
    signal: new AbortController().signal,
  } as unknown as Parameters<RestoreObjectAccess['decodeBlob']>[0];

  await expect(access.decodeBlob(input)).resolves.toEqual({
    sourceRef, contentSha256: storedSha256, sizeBytes: 8,
  });
  expect(discardLocal).not.toHaveBeenCalled();
  await expect(access.decodeBlob(input)).rejects.toThrow('synthetic attachment download failure');
  expect(discardLocal).toHaveBeenCalledExactlyOnceWith(sourceRef);
});
