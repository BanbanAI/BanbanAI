import { VirtualHeaderCell, VirtualStickyOffsets, VirtualTableColumn } from "./types";

export const DEFAULT_COLUMN_WIDTH = 160;

export const getColumnWidth = (column: VirtualTableColumn) => {
  return Number(column.width) > 0 ? Number(column.width) : DEFAULT_COLUMN_WIDTH;
};

export const flattenVirtualColumns = (columns: VirtualTableColumn[] = []) => {
  const leaves: VirtualTableColumn[] = [];

  const walk = (items: VirtualTableColumn[] = []) => {
    items.forEach((column) => {
      if (column.children?.length) {
        walk(column.children);
        return;
      }
      leaves.push(column);
    });
  };

  walk(columns);
  return leaves;
};

export const MIN_FIT_COLUMN_WIDTH = 96;

type FitVirtualColumnsOptions = {
  columns: VirtualTableColumn[];
  viewportWidth: number;
  lockedKeys?: ReadonlySet<string>;
};

const isFitColumn = (column: VirtualTableColumn, lockedKeys?: ReadonlySet<string>) => (
  column.meta?.kind === "data"
  && column.resizable !== false
  && !lockedKeys?.has(column.key)
);


export const collectResizableDataColumnWidths = (columns: VirtualTableColumn[] = []) => {
  const widths: Record<string, number> = {};
  flattenVirtualColumns(columns).forEach((column) => {
    if (column.meta?.kind !== "data" || column.resizable === false) return;
    widths[column.key] = getColumnWidth(column);
  });
  return widths;
};


export const fitVirtualColumnsToWidth = ({
  columns,
  viewportWidth,
  lockedKeys,
}: FitVirtualColumnsOptions) => {
  if (!(viewportWidth > 0) || !columns.length) return columns;
  const leaves = flattenVirtualColumns(columns);
  const adjustableColumns = leaves.filter(column => isFitColumn(column, lockedKeys));
  if (!adjustableColumns.length) return columns;

  const totalWidth = leaves.reduce((width, column) => width + getColumnWidth(column), 0);
  const adjustableWidth = adjustableColumns.reduce((width, column) => width + getColumnWidth(column), 0);
  const fixedWidth = totalWidth - adjustableWidth;
  const targetWidth = Math.max(viewportWidth - fixedWidth, adjustableColumns.length * MIN_FIT_COLUMN_WIDTH);
  if (Math.abs(targetWidth - adjustableWidth) < 1) return columns;

  const scale = targetWidth / adjustableWidth;
  const fittedWidths = new Map<string, number>();
  let assignedWidth = 0;
  adjustableColumns.forEach((column, index) => {
    const isLast = index === adjustableColumns.length - 1;
    const width = isLast
      ? Math.max(MIN_FIT_COLUMN_WIDTH, targetWidth - assignedWidth)
      : Math.max(MIN_FIT_COLUMN_WIDTH, Math.round(getColumnWidth(column) * scale));
    fittedWidths.set(column.key, width);
    assignedWidth += width;
  });

  const applyWidths = (items: VirtualTableColumn[]): VirtualTableColumn[] => (
    items.map(column => ({
      ...column,
      ...(fittedWidths.has(column.key) ? { width: fittedWidths.get(column.key) } : {}),
      ...(column.children?.length ? { children: applyWidths(column.children) } : {}),
    }))
  );

  return applyWidths(columns);
};

const normalizeHeaderDepth = (value: unknown) => {
  const depth = Math.floor(Number(value) || 0);
  return depth > 0 ? depth : undefined;
};

export const resolveColumnHeaderDepth = (
  column: VirtualTableColumn,
  fallbackDepth: number,
): number => {
  const normalizedFallbackDepth = Math.max(1, Math.floor(Number(fallbackDepth) || 1));
  const explicitDepth = normalizeHeaderDepth(column.headerDepth);
  if (explicitDepth == null) {
    return normalizedFallbackDepth;
  }
  return Math.max(normalizedFallbackDepth, explicitDepth);
};

export const getColumnMaxDepth = (
  column: VirtualTableColumn,
  fallbackDepth = 1,
): number => {
  const depth = resolveColumnHeaderDepth(column, fallbackDepth);
  if (!column.children?.length) {
    return depth;
  }
  return Math.max(...column.children.map((child) => getColumnMaxDepth(child, depth + 1)));
};

export const getColumnsMaxDepth = (columns: VirtualTableColumn[] = []): number => {
  if (!columns.length) {
    return 0;
  }
  return Math.max(...columns.map((column) => getColumnMaxDepth(column, 1)));
};

const getLeafCount = (column: VirtualTableColumn): number => {
  if (!column.children?.length) {
    return 1;
  }
  return column.children.reduce((count, child) => count + getLeafCount(child), 0);
};

export const buildHeaderRows = (columns: VirtualTableColumn[] = []) => {
  if (!columns.length) {
    return [] as VirtualHeaderCell[][];
  }

  const maxDepth = getColumnsMaxDepth(columns);
  const rows: VirtualHeaderCell[][] = Array.from({ length: maxDepth }, () => []);

  const visit = (column: VirtualTableColumn, fallbackDepth: number) => {
    const depth = resolveColumnHeaderDepth(column, fallbackDepth);
    const isLeaf = !column.children?.length;
    const childHeaderDepth = isLeaf
      ? depth + 1
      : Math.min(...column.children!.map((child) => resolveColumnHeaderDepth(child, depth + 1)));
    rows[depth - 1].push({
      key: column.key,
      title: column.title,
      depth,
      colSpan: isLeaf ? 1 : getLeafCount(column),
      rowSpan: isLeaf ? (maxDepth - depth + 1) : Math.max(1, childHeaderDepth - depth),
      isLeaf,
      column,
    });

    column.children?.forEach((child) => visit(child, depth + 1));
  };

  columns.forEach((column) => visit(column, 1));
  return rows;
};

export const computeStickyOffsets = (columns: VirtualTableColumn[] = []): VirtualStickyOffsets => {
  const left: Record<string, number> = {};
  const right: Record<string, number> = {};

  let leftOffset = 0;
  columns.forEach((column) => {
    if (column.fixed !== "left") {
      return;
    }
    left[column.key] = leftOffset;
    leftOffset += getColumnWidth(column);
  });

  let rightOffset = 0;
  [...columns].reverse().forEach((column) => {
    if (column.fixed !== "right") {
      return;
    }
    right[column.key] = rightOffset;
    rightOffset += getColumnWidth(column);
  });

  return {
    left,
    right,
  };
};
