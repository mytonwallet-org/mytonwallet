import {
  buildLegacyTokenAliases,
  type DeferredTokenReference,
  migrateTokenIdentifiers,
  restoreDeferredTokenReferences,
} from '../../util/tokenIdMigration';

/**
 * Native storage hands off public cache/settings JSON before decoding it into the current models. After the first
 * migration a retry leaves the migrated stores as they are and only restores the journaled references.
 */
export function migratePersistedTokenIdentifiers(
  json: string, pendingJson = '[]', aliases: Record<string, string> = {}, isRetry = false,
) {
  const input: unknown = JSON.parse(json);
  const pending: DeferredTokenReference[] = JSON.parse(pendingJson);
  const migration = isRetry
    ? { value: input, aliases: buildLegacyTokenAliases([input], aliases), deferred: [] }
    : migrateTokenIdentifiers(input, [], aliases);
  const restored = restoreDeferredTokenReferences(migration.value, pending, migration.aliases);
  const deferred = [...restored.deferred, ...migration.deferred];
  return JSON.stringify({
    value: restored.value,
    aliases: migration.aliases,
    deferred: [...new Map(deferred.map((entry) => [JSON.stringify(entry), entry])).values()],
  });
}
