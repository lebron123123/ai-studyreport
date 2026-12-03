export function activeOn(data, today) {
  return (!data.effectiveDate || data.effectiveDate <= today) && (!data.expiryDate || data.expiryDate >= today);
}

export function applyPublishedCoefficient(config, key, data, today) {
  delete config[key];
  if (activeOn(data, today) && data.hasExpertOverride && !data.derived && data.input !== false) {
    config[key] = data.expertValue;
  }
}
