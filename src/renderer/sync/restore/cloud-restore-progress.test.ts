import { expect, it } from 'vitest';
import { SyncConnectAttemptTable } from '../../schema/drizzle';
import { createWorkspaceProjectionFixture } from '../../services/workspace-projection.test-support';
import { hostedRestoreDependencies } from '../hosted/connect';
import { HostedTransportError } from '../providers/hosted/tauri-transport';
import { declaredBlobBytes, restoreCloudSyncGenerations } from './cloud-restore';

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
