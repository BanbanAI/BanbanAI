const aggregateBucketVersions = new Map<string, number>();

export function bumpAggregateBucketVersion(nocodeId?: string | null) {
  if (!nocodeId) return;
  aggregateBucketVersions.set(nocodeId, (aggregateBucketVersions.get(nocodeId) || 0) + 1);
}

export function getAggregateBucketVersionKey(nocodeIds: string[]) {
  return nocodeIds.map(nocodeId => `${nocodeId}#${aggregateBucketVersions.get(nocodeId) || 0}`).join("|");
}
