import type { FormSortField, FormTableColumnOrder } from '@common/types/nocode';
import type { FieldUID } from '@common/types/project';

export type HierarchyRow = Record<string, unknown>;
export const HIERARCHY_NODE_ID = Symbol('hierarchy-node-id');

export type HierarchyNode = {
  id: string;
  rowId: string;
  row: HierarchyRow;
  children: HierarchyNode[];
  hasChildren?: boolean;
};

export type FlattenedHierarchyNode = HierarchyNode & {
  depth: number;
  hasChildren: boolean;
};

export type HierarchyExpansionResult = {
  expandedIds: string[];
  visitedNodeCount: number;
  truncated: boolean;
};

export type HierarchyBuildOptions = {
  maxNodeCount?: number;
  maxDepth?: number;
  expandedIds?: Set<string>;
  occurrenceRegistry?: HierarchyOccurrenceRegistry;
};

export type HierarchyIndex = {
  rowsById: ReadonlyMap<string, HierarchyRow>;
  childrenByParentId: ReadonlyMap<string, readonly string[]>;
  hasChildrenByParentId: ReadonlyMap<string, boolean>;
  parentIdsByChildId: ReadonlyMap<string, ReadonlySet<string>>;
  rootIds: readonly string[];
  rootIdSet: ReadonlySet<string>;
};

export type HierarchyOccurrence = {
  token: string;
  parentToken?: string;
  rowId: string;
};

export type HierarchyOccurrenceRegistry = {
  nextId: number;
  occurrencesByToken: Map<string, HierarchyOccurrence>;
  tokensByParent: Map<string, Map<string, string>>;
};

export type HierarchyOccurrenceCleanupOptions = {
  expandedIds?: ReadonlySet<string>;
  retainedTokens?: ReadonlySet<string>;
  maxRegistrySize?: number;
};

const ROOT_OCCURRENCE_KEY = '';

export const createHierarchyOccurrenceRegistry = (): HierarchyOccurrenceRegistry => ({
  nextId: 1,
  occurrencesByToken: new Map(),
  tokensByParent: new Map(),
});

const getHierarchyOccurrenceToken = (
  registry: HierarchyOccurrenceRegistry,
  parentToken: string | undefined,
  rowId: string,
) => {
  const parentKey = parentToken || ROOT_OCCURRENCE_KEY;
  let tokensByRowId = registry.tokensByParent.get(parentKey);
  if (!tokensByRowId) {
    tokensByRowId = new Map();
    registry.tokensByParent.set(parentKey, tokensByRowId);
  }
  const existingToken = tokensByRowId.get(rowId);
  if (existingToken) return existingToken;
  const token = `h${registry.nextId.toString(36)}`;
  registry.nextId += 1;
  tokensByRowId.set(rowId, token);
  registry.occurrencesByToken.set(token, { token, parentToken, rowId });
  return token;
};

export const isHierarchyParentField = (field: {
  meta?: { extra?: { widgetType?: string; relatedDataMode?: string; relatedTableUID?: unknown } };
}, tableUID: string): boolean => {
  const extra = field.meta?.extra;
  return extra?.widgetType === 'widget.form.relatedData'
    && Array.isArray(extra.relatedTableUID)
    && String(extra.relatedTableUID[1] || '') === tableUID;
};

export const mergeHierarchySortFields = (
  editorSort: FormSortField[] = [],
  viewSort: FormSortField[] = [],
  headerSort: FormSortField[] = [],
) => {
  const fields = new Set<string>();
  return [editorSort, viewSort, headerSort].flatMap(sortFields => sortFields.filter(item => {
    if (fields.has(item.field)) return false;
    fields.add(item.field);
    return true;
  }));
};

export const mergeHierarchyColumnOrders = (
  editorOrders: FormTableColumnOrder = {},
  viewOrders: FormTableColumnOrder = {},
  headerOrders: FormTableColumnOrder = {},
) => Object.keys({ ...headerOrders, ...viewOrders, ...editorOrders }).reduce<FormTableColumnOrder>((result, key) => {
  result[key] = {
    ...(headerOrders[key] || {}),
    ...(editorOrders[key] || {}),
    ...(viewOrders[key] || {}),
  };
  return result;
}, {});

export const removeHierarchyInheritedColumnOrders = (
  columnOrders: FormTableColumnOrder = {},
  inheritedOrders: FormTableColumnOrder = {},
) => Object.keys(columnOrders).reduce<FormTableColumnOrder>((result, key) => {
  const inheritedFieldUIDs = new Set(Object.keys(inheritedOrders[key] || {}));
  const ownOrders = Object.entries(columnOrders[key] || {}).reduce<Record<string, number>>((orders, [uid, order]) => {
    if (!inheritedFieldUIDs.has(uid)) orders[uid] = order;
    return orders;
  }, {});
  if (Object.keys(ownOrders).length) result[key] = ownOrders;
  return result;
}, {});

export const normalizeHierarchyFieldSetting = (
  columns: Array<{ uid: FieldUID }>,
  hiddenColumnIds: FieldUID[] = [],
  columnOrders: FormTableColumnOrder = {},
) => {
  const fieldUIDSet = new Set(columns.map(column => column.uid));
  const rootOrders = columnOrders.__root__ || {};
  const originalIndexes = new Map(columns.map((column, index) => [column.uid, index]));
  const orderedColumns = [...columns].sort((left, right) => {
    const leftOrder = rootOrders[left.uid];
    const rightOrder = rootOrders[right.uid];
    if (leftOrder === undefined && rightOrder === undefined) {
      return (originalIndexes.get(left.uid) || 0) - (originalIndexes.get(right.uid) || 0);
    }
    if (leftOrder === undefined) return 1;
    if (rightOrder === undefined) return -1;
    return leftOrder - rightOrder;
  });
  const orderedFieldUIDs = orderedColumns.map(column => column.uid);
  const hiddenSet = new Set(hiddenColumnIds.filter(uid => fieldUIDSet.has(uid)));
  let displayFieldUIDs = orderedFieldUIDs.filter(uid => !hiddenSet.has(uid));
  if (!displayFieldUIDs.length) {
    displayFieldUIDs = orderedFieldUIDs;
    hiddenSet.clear();
  }
  const normalizedRootOrders = orderedFieldUIDs.reduce<Record<FieldUID, number>>((result, uid, index) => {
    result[uid] = index;
    return result;
  }, {});

  return {
    displayFieldUIDs,
    hiddenColumns: orderedFieldUIDs.filter(uid => hiddenSet.has(uid)),
    columnOrders: orderedFieldUIDs.length ? { __root__: normalizedRootOrders } : {},
  };
};

const getRowId = (row: HierarchyRow, rowKey?: string): string => {
  const value = (rowKey ? row[rowKey] : undefined) ?? row._uuid ?? row._id ?? row.id;
  return value === undefined || value === null ? '' : String(value);
};

const getRelationId = (value: unknown): string => {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (!value || typeof value !== 'object') return '';
  const relation = value as Record<string, unknown>;
  return getRowId(relation);
};

const getParentIds = (row: HierarchyRow, parentFieldUID: string): string[] => {
  const value = row[parentFieldUID];
  const relations = Array.isArray(value) ? value : [value];
  return Array.from(new Set(relations.map(getRelationId).filter(Boolean)));
};

export const createHierarchyIndex = (
  rows: HierarchyRow[],
  parentFieldUID: string,
  rowKey?: string,
  knownHasChildrenByParentId: ReadonlyMap<string, boolean> = new Map(),
): HierarchyIndex => {
  const rowsById = new Map<string, HierarchyRow>();
  const childrenByParentId = new Map<string, string[]>();
  const parentIdsByChildId = new Map<string, Set<string>>();
  const rootIds: string[] = [];

  rows.forEach((row) => {
    const id = getRowId(row, rowKey);
    if (!id || rowsById.has(id)) return;
    rowsById.set(id, row);
  });

  rows.forEach((row) => {
    const id = getRowId(row, rowKey);
    if (!id || !rowsById.has(id)) return;
    const parentIds = getParentIds(row, parentFieldUID)
      .filter(parentId => parentId !== id && rowsById.has(parentId));
    if (!parentIds.length) {
      rootIds.push(id);
      return;
    }
    parentIds.forEach((parentId) => {
      const children = childrenByParentId.get(parentId) || [];
      children.push(id);
      childrenByParentId.set(parentId, children);
      const childParents = parentIdsByChildId.get(id) || new Set<string>();
      childParents.add(parentId);
      parentIdsByChildId.set(id, childParents);
    });
  });

  const reachableIds = new Set<string>();
  const collectReachableIds = (startId: string) => {
    const stack = [startId];
    while (stack.length) {
      const id = stack.pop();
      if (!id || reachableIds.has(id)) continue;
      reachableIds.add(id);
      const children = childrenByParentId.get(id) || [];
      for (let index = children.length - 1; index >= 0; index -= 1) {
        stack.push(children[index]);
      }
    }
  };
  rootIds.forEach(collectReachableIds);
  rowsById.forEach((_, id) => {
    if (reachableIds.has(id)) return;
    rootIds.push(id);
    collectReachableIds(id);
  });

  return {
    rowsById,
    childrenByParentId,
    hasChildrenByParentId: new Map(knownHasChildrenByParentId),
    parentIdsByChildId,
    rootIds,
    rootIdSet: new Set(rootIds),
  };
};

export const pruneHierarchyOccurrenceRegistry = (
  hierarchyIndex: HierarchyIndex,
  registry: HierarchyOccurrenceRegistry,
  options: HierarchyOccurrenceCleanupOptions = {},
): Set<string> => {
  const validTokens = new Set<string>();
  const queue: string[] = [];
  const rootTokens = registry.tokensByParent.get(ROOT_OCCURRENCE_KEY);
  rootTokens?.forEach((token, rowId) => {
    const occurrence = registry.occurrencesByToken.get(token);
    if (
      occurrence?.parentToken === undefined
      && occurrence.rowId === rowId
      && hierarchyIndex.rootIdSet.has(rowId)
    ) {
      validTokens.add(token);
      queue.push(token);
    }
  });

  for (let index = 0; index < queue.length; index += 1) {
    const parentToken = queue[index];
    const parentOccurrence = registry.occurrencesByToken.get(parentToken);
    if (!parentOccurrence) continue;
    registry.tokensByParent.get(parentToken)?.forEach((token, rowId) => {
      const occurrence = registry.occurrencesByToken.get(token);
      if (
        occurrence?.parentToken === parentToken
        && occurrence.rowId === rowId
        && hierarchyIndex.parentIdsByChildId.get(rowId)?.has(parentOccurrence.rowId)
      ) {
        validTokens.add(token);
        queue.push(token);
      }
    });
  }

  const nonExpandableExpandedTokens = new Set<string>();
  const ancestorRowIdCounts = new Map<string, number>();
  const traversalStack = Array.from(rootTokens?.values() || [])
    .filter(token => validTokens.has(token))
    .reverse()
    .map(token => ({ token, exiting: false }));
  while (traversalStack.length) {
    const step = traversalStack.pop();
    if (!step) continue;
    const occurrence = registry.occurrencesByToken.get(step.token);
    if (!occurrence) continue;
    if (step.exiting) {
      const count = ancestorRowIdCounts.get(occurrence.rowId) || 0;
      if (count <= 1) ancestorRowIdCounts.delete(occurrence.rowId);
      else ancestorRowIdCounts.set(occurrence.rowId, count - 1);
      continue;
    }

    if (options.expandedIds?.has(step.token)) {
      const hasExpandableChild = (hierarchyIndex.childrenByParentId.get(occurrence.rowId) || [])
        .some(childId => (
          childId !== occurrence.rowId
          && hierarchyIndex.rowsById.has(childId)
          && !ancestorRowIdCounts.has(childId)
        ));
      if (!hasExpandableChild) nonExpandableExpandedTokens.add(step.token);
    }

    ancestorRowIdCounts.set(
      occurrence.rowId,
      (ancestorRowIdCounts.get(occurrence.rowId) || 0) + 1,
    );
    traversalStack.push({ token: step.token, exiting: true });
    const childTokens = registry.tokensByParent.get(step.token);
    Array.from(childTokens?.values() || [])
      .filter(token => validTokens.has(token))
      .reverse()
      .forEach(token => traversalStack.push({ token, exiting: false }));
  }

  let retainedTokens = validTokens;
  const maxRegistrySize = Number.isFinite(options.maxRegistrySize)
    ? Math.max(0, Math.floor(options.maxRegistrySize as number))
    : Number.POSITIVE_INFINITY;
  if (validTokens.size > maxRegistrySize) {
    const protectedTokens = new Set<string>();
    const collectUnprotectedPath = (token: string) => {
      const path: string[] = [];
      let currentToken: string | undefined = token;
      while (currentToken && validTokens.has(currentToken) && !protectedTokens.has(currentToken)) {
        path.push(currentToken);
        currentToken = registry.occurrencesByToken.get(currentToken)?.parentToken;
      }
      return path;
    };
    options.retainedTokens?.forEach((token) => {
      collectUnprotectedPath(token).forEach(pathToken => protectedTokens.add(pathToken));
    });
    options.expandedIds?.forEach((token) => {
      if (nonExpandableExpandedTokens.has(token)) return;
      const path = collectUnprotectedPath(token);
      if (protectedTokens.size + path.length > maxRegistrySize) return;
      path.forEach(pathToken => protectedTokens.add(pathToken));
    });
    retainedTokens = protectedTokens;
  }

  const removedTokens = new Set<string>(nonExpandableExpandedTokens);
  registry.occurrencesByToken.forEach((_, token) => {
    if (retainedTokens.has(token)) return;
    removedTokens.add(token);
    registry.occurrencesByToken.delete(token);
  });
  registry.tokensByParent.forEach((tokensByRowId, parentKey) => {
    tokensByRowId.forEach((token, rowId) => {
      if (!retainedTokens.has(token)) tokensByRowId.delete(rowId);
    });
    if (!tokensByRowId.size) registry.tokensByParent.delete(parentKey);
  });
  return removedTokens;
};

export const materializeHierarchyTree = (
  hierarchyIndex: HierarchyIndex,
  options: HierarchyBuildOptions = {},
): HierarchyNode[] => {
  const { rowsById, childrenByParentId, rootIds } = hierarchyIndex;
  const occurrenceRegistry = options.occurrenceRegistry || createHierarchyOccurrenceRegistry();

  type HierarchyPath = {
    rowId: string;
    token: string;
    parent?: HierarchyPath;
  };
  const isInPath = (path: HierarchyPath | undefined, id: string) => {
    let current = path;
    while (current) {
      if (current.rowId === id) return true;
      current = current.parent;
    }
    return false;
  };
  const maxNodeCount = Number.isFinite(options.maxNodeCount)
    ? Math.max(0, Math.floor(options.maxNodeCount || 0))
    : Number.POSITIVE_INFINITY;
  if (options.maxNodeCount !== undefined || options.maxDepth !== undefined) {
    const result: HierarchyNode[] = [];
    const maxDepth = options.maxDepth ?? Number.POSITIVE_INFINITY;
    const stack = [{
      rowIds: rootIds,
      index: 0,
      parentNode: undefined as HierarchyNode | undefined,
      parentToken: undefined as string | undefined,
      depth: 0,
      activeRowId: undefined as string | undefined,
    }];
    const activeRowIds = new Set<string>();
    let nodeCount = 0;

    while (stack.length && nodeCount < maxNodeCount) {
      const current = stack[stack.length - 1];
      if (current.index >= current.rowIds.length) {
        stack.pop();
        if (current.activeRowId) activeRowIds.delete(current.activeRowId);
        continue;
      }
      const rowId = current.rowIds[current.index];
      current.index += 1;
      const row = rowsById.get(rowId);
      if (!row || activeRowIds.has(rowId)) continue;
      const nodeId = getHierarchyOccurrenceToken(
        occurrenceRegistry,
        current.parentToken,
        rowId,
      );
      const childIds = childrenByParentId.get(rowId) || [];
      const hasChildren = hierarchyIndex.hasChildrenByParentId.has(rowId)
        ? hierarchyIndex.hasChildrenByParentId.get(rowId) === true
        : true;
      const node: HierarchyNode = {
        id: nodeId,
        rowId,
        row,
        children: [],
        hasChildren,
      };
      if (current.parentNode) {
        current.parentNode.children.push(node);
      } else {
        result.push(node);
      }
      nodeCount += 1;

      const isExpanded = options.expandedIds
        ? options.expandedIds.has(node.id)
        : current.depth < maxDepth;
      if (!hasChildren || !isExpanded || current.depth >= maxDepth) continue;
      activeRowIds.add(rowId);
      stack.push({
        rowIds: childIds,
        index: 0,
        parentNode: node,
        parentToken: node.id,
        depth: current.depth + 1,
        activeRowId: rowId,
      });
    }

    return result;
  }
  const buildNode = (id: string, parentPath?: HierarchyPath): HierarchyNode | undefined => {
    const row = rowsById.get(id);
    if (!row || isInPath(parentPath, id)) return undefined;
    const path: HierarchyPath = {
      rowId: id,
      token: getHierarchyOccurrenceToken(occurrenceRegistry, parentPath?.token, id),
      parent: parentPath,
    };
    let children: HierarchyNode[] | undefined;
    return {
      id: path.token,
      rowId: id,
      row,
      hasChildren: hierarchyIndex.hasChildrenByParentId.has(id)
        ? hierarchyIndex.hasChildrenByParentId.get(id) === true
        : true,
      get children() {
        children ||= (childrenByParentId.get(id) || [])
          .map(childId => buildNode(childId, path))
          .filter((node): node is HierarchyNode => !!node);
        return children;
      },
    };
  };

  return rootIds
    .map(id => buildNode(id))
    .filter((node): node is HierarchyNode => !!node);
};

export const buildHierarchyTree = (
  rows: HierarchyRow[],
  parentFieldUID: string,
  rowKey?: string,
  options: HierarchyBuildOptions = {},
): HierarchyNode[] => materializeHierarchyTree(
  createHierarchyIndex(rows, parentFieldUID, rowKey),
  options,
);

export const flattenHierarchyTree = (
  nodes: HierarchyNode[],
  expandedIds: Set<string>,
  depth = 0,
): FlattenedHierarchyNode[] => flattenHierarchyTreeWithLimit(
  nodes,
  expandedIds,
  Number.POSITIVE_INFINITY,
  depth,
).nodes;

export const flattenHierarchyTreeWithLimit = (
  nodes: HierarchyNode[],
  expandedIds: Set<string>,
  maxNodeCount: number,
  depth = 0,
): { nodes: FlattenedHierarchyNode[]; truncated: boolean } => {
  const limit = Number.isFinite(maxNodeCount)
    ? Math.max(0, Math.floor(maxNodeCount))
    : Number.POSITIVE_INFINITY;
  const result: FlattenedHierarchyNode[] = [];
  const stack = [...nodes].reverse().map(node => ({ node, depth }));

  while (stack.length) {
    if (result.length >= limit) {
      return { nodes: result, truncated: true };
    }
    const current = stack.pop();
    if (!current) break;
    const hasChildren = current.node.hasChildren ?? current.node.children.length > 0;
    const children = expandedIds.has(current.node.id)
      ? current.node.children
      : [];
    result.push({
      id: current.node.id,
      rowId: current.node.rowId,
      row: current.node.row,
      children,
      depth: current.depth,
      hasChildren,
    });
    if (!expandedIds.has(current.node.id)) continue;
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ node: children[index], depth: current.depth + 1 });
    }
  }

  return { nodes: result, truncated: false };
};

export const collectHierarchyExpandedIds = (
  nodes: HierarchyNode[],
  options: {
    maxDepth?: number;
    maxNodeCount?: number;
  } = {},
): HierarchyExpansionResult => {
  const maxDepth = options.maxDepth ?? Number.POSITIVE_INFINITY;
  const maxNodeCount = Number.isFinite(options.maxNodeCount)
    ? Math.max(0, Math.floor(options.maxNodeCount || 0))
    : Number.POSITIVE_INFINITY;
  const expandedIds: string[] = [];
  const stack = [...nodes].reverse().map(node => ({ node, depth: 0 }));
  let visitedNodeCount = 0;

  while (stack.length) {
    if (visitedNodeCount >= maxNodeCount) {
      return { expandedIds, visitedNodeCount, truncated: true };
    }
    const current = stack.pop();
    if (!current) break;
    visitedNodeCount += 1;
    if (current.depth >= maxDepth) continue;
    const children = current.node.children;
    if (!children.length) continue;
    expandedIds.push(current.node.id);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ node: children[index], depth: current.depth + 1 });
    }
  }

  return { expandedIds, visitedNodeCount, truncated: false };
};

export const getHierarchyAllExpandableIds = (nodes: HierarchyNode[]): string[] =>
  collectHierarchyExpandedIds(nodes).expandedIds;
