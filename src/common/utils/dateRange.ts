const DATE_RANGE_START_KEYS = ["start", "startDate", "startTime", "begin", "from"];
const DATE_RANGE_END_KEYS = ["end", "endDate", "endTime", "finish", "to"];


export const readDateRangeBounds = (value: unknown): [unknown, unknown] | null => {
  if (Array.isArray(value)) {
    return value.length === 2 ? [value[0], value[1]] : null;
  }
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const startKey = DATE_RANGE_START_KEYS.find(key => record[key] !== undefined);
  const endKey = DATE_RANGE_END_KEYS.find(key => record[key] !== undefined);
  if (!startKey || !endKey) return null;
  return [record[startKey], record[endKey]];
};