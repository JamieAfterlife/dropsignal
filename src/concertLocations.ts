export interface ConcertLocationOption {
  city: string;
  region: string;
  country: string;
  aliases?: string[];
}

export const CONCERT_LOCATIONS: ConcertLocationOption[] = [
  // New Zealand (NZ)
  { city: 'Auckland', region: 'North Island', country: 'NZ' },
  { city: 'Wellington', region: 'North Island', country: 'NZ' },
  { city: 'Hamilton', region: 'North Island', country: 'NZ' },
  { city: 'Tauranga', region: 'North Island', country: 'NZ', aliases: ['mount maunganui', 'mt maunganui'] },
  { city: 'Napier', region: 'North Island', country: 'NZ', aliases: ['hastings'] },
  { city: 'New Plymouth', region: 'North Island', country: 'NZ' },
  { city: 'Palmerston North', region: 'North Island', country: 'NZ' },
  { city: 'Rotorua', region: 'North Island', country: 'NZ' },
  { city: 'Whangarei', region: 'North Island', country: 'NZ' },
  { city: 'Christchurch', region: 'South Island', country: 'NZ' },
  { city: 'Dunedin', region: 'South Island', country: 'NZ' },
  { city: 'Queenstown', region: 'South Island', country: 'NZ' },
  { city: 'Nelson', region: 'South Island', country: 'NZ' },
  { city: 'Invercargill', region: 'South Island', country: 'NZ' },

  // Australia (AU)
  { city: 'Sydney', region: 'NSW', country: 'AU' },
  { city: 'Melbourne', region: 'VIC', country: 'AU' },
  { city: 'Brisbane', region: 'QLD', country: 'AU' },
  { city: 'Perth', region: 'WA', country: 'AU' },
  { city: 'Adelaide', region: 'SA', country: 'AU' },
  { city: 'Hobart', region: 'TAS', country: 'AU' },
  { city: 'Canberra', region: 'ACT', country: 'AU' },
  { city: 'Gold Coast', region: 'QLD', country: 'AU' },
  { city: 'Newcastle', region: 'NSW', country: 'AU' },
  { city: 'Darwin', region: 'NT', country: 'AU' },
];

export function findConcertLocation(city: string): ConcertLocationOption | undefined {
  const lower = city.trim().toLowerCase();
  if (!lower) return undefined;
  return CONCERT_LOCATIONS.find((loc) => loc.city.toLowerCase() === lower);
}

export interface TimezoneOption {
  value: string;
  label: string;
  group: 'New Zealand' | 'Australia' | 'International';
}

export const TIMEZONE_OPTIONS: TimezoneOption[] = [
  // New Zealand
  { value: 'Pacific/Auckland', label: 'Auckland / Wellington / Christchurch (NZ)', group: 'New Zealand' },

  // Australia
  { value: 'Australia/Sydney', label: 'Sydney / Newcastle / Canberra (NSW / ACT)', group: 'Australia' },
  { value: 'Australia/Melbourne', label: 'Melbourne (VIC)', group: 'Australia' },
  { value: 'Australia/Brisbane', label: 'Brisbane / Gold Coast (QLD)', group: 'Australia' },
  { value: 'Australia/Adelaide', label: 'Adelaide (SA)', group: 'Australia' },
  { value: 'Australia/Perth', label: 'Perth (WA)', group: 'Australia' },
  { value: 'Australia/Hobart', label: 'Hobart (TAS)', group: 'Australia' },
  { value: 'Australia/Darwin', label: 'Darwin (NT)', group: 'Australia' },

  // International
  { value: 'Europe/London', label: 'London (UK)', group: 'International' },
  { value: 'Europe/Berlin', label: 'Berlin / Paris (CET)', group: 'International' },
  { value: 'America/New_York', label: 'New York (US Eastern)', group: 'International' },
  { value: 'America/Chicago', label: 'Chicago (US Central)', group: 'International' },
  { value: 'America/Los_Angeles', label: 'Los Angeles (US Pacific)', group: 'International' },
  { value: 'Asia/Tokyo', label: 'Tokyo (JST)', group: 'International' },
  { value: 'Asia/Singapore', label: 'Singapore (SGT)', group: 'International' },
  { value: 'UTC', label: 'UTC', group: 'International' },
];

export const CITY_TIMEZONE_MAP: Record<string, string> = {
  Auckland: 'Pacific/Auckland',
  Wellington: 'Pacific/Auckland',
  Hamilton: 'Pacific/Auckland',
  Tauranga: 'Pacific/Auckland',
  Napier: 'Pacific/Auckland',
  'New Plymouth': 'Pacific/Auckland',
  'Palmerston North': 'Pacific/Auckland',
  Rotorua: 'Pacific/Auckland',
  Whangarei: 'Pacific/Auckland',
  Christchurch: 'Pacific/Auckland',
  Dunedin: 'Pacific/Auckland',
  Queenstown: 'Pacific/Auckland',
  Nelson: 'Pacific/Auckland',
  Invercargill: 'Pacific/Auckland',
  Sydney: 'Australia/Sydney',
  Newcastle: 'Australia/Sydney',
  Canberra: 'Australia/Sydney',
  Melbourne: 'Australia/Melbourne',
  Brisbane: 'Australia/Brisbane',
  'Gold Coast': 'Australia/Brisbane',
  Perth: 'Australia/Perth',
  Adelaide: 'Australia/Adelaide',
  Hobart: 'Australia/Hobart',
  Darwin: 'Australia/Darwin',
};

export function timezoneForConcertCity(city: string): string | undefined {
  const loc = findConcertLocation(city);
  return loc ? CITY_TIMEZONE_MAP[loc.city] : CITY_TIMEZONE_MAP[city.trim()];
}

export function detectBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Pacific/Auckland';
  } catch {
    return 'Pacific/Auckland';
  }
}

export function getTimezoneLabel(tz: string): string {
  return TIMEZONE_OPTIONS.find((opt) => opt.value === tz)?.label || tz;
}
