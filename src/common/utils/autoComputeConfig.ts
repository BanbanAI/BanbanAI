type AutoComputeConfigExtra = {
  widgetType?: string;
  computeType?: string;
  formula?: unknown;
};


export const isAutoComputeFormula = (extra?: AutoComputeConfigExtra | null) => Boolean(
  extra?.widgetType === "widget.form.autoCompute"
  && extra.formula
  && (!extra.computeType || extra.computeType === "formula"),
);