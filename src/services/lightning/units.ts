export type DistanceUnit = 'mi' | 'km';

const KM_PER_MILE = 1.609344;

export function kmToUnit(km: number, unit: DistanceUnit): number {
  return unit === 'mi' ? km / KM_PER_MILE : km;
}

export function unitToKm(value: number, unit: DistanceUnit): number {
  return unit === 'mi' ? value * KM_PER_MILE : value;
}

export function unitLabel(unit: DistanceUnit): string {
  return unit === 'mi' ? 'mi' : 'km';
}

/** Distance text such as "6.2 mi". Values under 10 keep one decimal. */
export function formatDistance(km: number, unit: DistanceUnit, decimals?: number): string {
  const value = kmToUnit(km, unit);
  const places = decimals ?? (value < 10 ? 1 : 0);
  return `${value.toFixed(places)} ${unitLabel(unit)}`;
}

/** Whole-number ring size, e.g. "10 mi" for a 16 km ring. */
export function formatRadius(km: number, unit: DistanceUnit): string {
  return `${Math.round(kmToUnit(km, unit))} ${unitLabel(unit)}`;
}

/** Best guess for a first visit: miles in the US, UK, Liberia and Myanmar. */
export function defaultUnitForLocale(locale: string | undefined): DistanceUnit {
  const region = (locale ?? '').split(/[-_]/)[1]?.toUpperCase();
  return region === 'US' || region === 'GB' || region === 'LR' || region === 'MM' ? 'mi' : 'km';
}
