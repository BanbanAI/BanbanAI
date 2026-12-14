export type ResolveFillHeightInput = {
  enabled: boolean;
  isBottomMost: boolean;
  boardHeight: number;
  containerGap: number;
  widgetTop: number;
  gridHeight: number;
};


export const resolveFillHeight = (input: ResolveFillHeightInput): number => {
  const { enabled, isBottomMost, boardHeight, containerGap, widgetTop, gridHeight } = input;
  if (!enabled || !isBottomMost || boardHeight <= 0) return gridHeight;
  const target = Math.floor(boardHeight) - containerGap - widgetTop;
  return Math.max(gridHeight, target);
};
