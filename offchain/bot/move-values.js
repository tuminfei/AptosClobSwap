export function scalarValue(result) {
  const value = Array.isArray(result) ? result[0] : result;
  if (value == null) return null;
  return String(value);
}

export function optionValue(result) {
  const value = Array.isArray(result) ? result[0] : result;
  if (value == null) return null;
  if (typeof value === "object" && Array.isArray(value.vec)) {
    return value.vec.length === 0 ? null : String(value.vec[0]);
  }
  return String(value);
}

export function booleanValue(result) {
  const value = Array.isArray(result) ? result[0] : result;
  return value === true || value === "true";
}
