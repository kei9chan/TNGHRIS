/** Only for business-unit labels and legacy imports. Never use these text aliases for permissions. */
export const atcLegalName = 'ATHOUSANDCONCEPTS INC.';

export function businessUnitName(unit = ''): string {
  const name = unit.trim();
  const formerUnit = /^(?:TNG(?:[\s-]*\(?(?:Corp(?:oration|orate)?\.?)(?:\s+(?:Office|HQ))?\)?)?|Corporate (?:Office|HQ)|HQ|ATHOUSANDCONCEPTS,?\s+INC\.?)$/i;
  return formerUnit.test(name) ? atcLegalName : name;
}
