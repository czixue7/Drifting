import { eq } from 'drizzle-orm';
import { getDb } from '../../lib/db';
import { canUseHostedService } from '../../lib/config';
import { getHostedSessionBinding } from '../../lib/hosted-session-binding';
import { flushLocalApplicationPersistence } from '../../lib/persistence-lifecycle';
import { events } from '../../lib/events';
import { ProjectAssetTable } from '../../schema/drizzle';
import { assetStoreService, projectAssetVariantExt } from '../../services/asset-store.service';
import { productSyncRuntimeControl } from '../product-runtime-control';
import { holdHostedProvisioning } from '../provision/hosted-runtime';
import { createHostedProvider } from '../providers/hosted/tauri-transport';
import { holdHostedDiscovery } from './runtime';
import { deleteProjectWithRemoteConfirmation, ProjectDeletionError, removeProjectCloudCopy } from './project-deletion';

let tail: Promise<unknown> = Promise.resolve();
/** Serialize project deletes and drain background writers before inspecting ownership. */
function runProjectDeletion<T>(
  projectId: string, userId: string,
  execute: (input: Parameters<typeof deleteProjectWithRemoteConfirmation>[0]) => Promise<T>,
) {
  const operation = tail.catch(() => {}).then(async () => {
    const release: (() => void)[] = [];
    try {
      release.push(await holdHostedDiscovery());
      release.push(await holdHostedProvisioning());
      release.push(await productSyncRuntimeControl.hold());
      await flushLocalApplicationPersistence();
      const provider = createHostedProvider();
      return await execute({
        db: getDb(), projectId, userId, signal: AbortSignal.timeout(60_000),
        dependencies: {
          hostedEnabled: canUseHostedService(),
          accountSubject: () => getHostedSessionBinding()?.accountSubject ?? null,
          deleteRemote: input => provider.deleteProjectGeneration(input),
        },
      });
    } finally {
      for (const resume of release.reverse()) resume();
      events.emit('sync:authority-changed');
    }
  });
  tail = operation;
  return operation;
}

export function deleteProjectEverywhere(projectId: string, userId: string) {
  return runProjectDeletion(projectId, userId, deleteProjectWithRemoteConfirmation);
}

export function keepProjectOnDevice(projectId: string, userId: string) {
  return runProjectDeletion(projectId, userId, async input => {
    const assets = await input.db.select().from(ProjectAssetTable).where(eq(ProjectAssetTable.projectId, projectId));
    for (const asset of assets) {
      input.signal.throwIfAborted();
      const file = await assetStoreService.getPath(projectId, asset.id, 'source', projectAssetVariantExt(asset, 'source'));
      if (file?.sizeBytes !== asset.sourceSizeBytes) throw new ProjectDeletionError('missing-assets');
    }
    return removeProjectCloudCopy(input);
  });
}
