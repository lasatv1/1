/** ITU Maritime Identification Digits (first 3 digits of MMSI) → Flag State. */
const MID_TABLE: Record<string, string> = {
  '201': 'Albania', '205': 'Belgium', '209': 'Cyprus', '210': 'Cyprus', '211': 'Germany',
  '212': 'Cyprus', '215': 'Malta', '218': 'Germany', '219': 'Denmark', '220': 'Denmark',
  '224': 'Spain', '225': 'Spain', '226': 'France', '227': 'France', '228': 'France',
  '229': 'Malta', '230': 'Finland', '231': 'Faroe Islands', '232': 'United Kingdom',
  '233': 'United Kingdom', '234': 'United Kingdom', '235': 'United Kingdom',
  '236': 'Gibraltar', '237': 'Greece', '238': 'Croatia', '239': 'Greece', '240': 'Greece',
  '241': 'Greece', '244': 'Netherlands', '245': 'Netherlands', '246': 'Netherlands',
  '247': 'Italy', '248': 'Malta', '249': 'Malta', '250': 'Ireland', '255': 'Madeira',
  '256': 'Malta', '257': 'Norway', '258': 'Norway', '259': 'Norway', '261': 'Poland',
  '263': 'Portugal', '265': 'Sweden', '266': 'Sweden', '271': 'Türkiye',
  '272': 'Ukraine', '273': 'Russia', '274': 'North Macedonia', '275': 'Latvia',
  '276': 'Estonia', '277': 'Lithuania', '303': 'Alaska (US)', '304': 'Antigua & Barbuda',
  '305': 'Antigua & Barbuda', '308': 'Bahamas', '309': 'Bahamas', '310': 'Bermuda',
  '311': 'Bahamas', '312': 'Belize', '314': 'Barbados', '316': 'Canada',
  '319': 'Cayman Islands', '338': 'United States', '345': 'Mexico',
  '351': 'Panama', '352': 'Panama', '353': 'Panama', '354': 'Panama',
  '355': 'Panama', '356': 'Panama', '357': 'Panama', '366': 'United States',
  '367': 'United States', '368': 'United States', '369': 'United States',
  '370': 'Panama', '371': 'Panama', '372': 'Panama', '373': 'Panama', '374': 'Panama',
  '375': 'St Vincent & Grenadines', '376': 'St Vincent & Grenadines', '377': 'St Vincent & Grenadines',
  '378': 'British Virgin Islands', '403': 'Saudi Arabia', '405': 'Bangladesh',
  '412': 'China', '413': 'China', '414': 'China', '416': 'Taiwan', '419': 'India',
  '422': 'Iran', '428': 'Israel', '431': 'Japan', '432': 'Japan',
  '440': 'South Korea', '441': 'South Korea', '445': 'North Korea',
  '447': 'Kuwait', '450': 'Lebanon', '455': 'Maldives', '461': 'Oman',
  '463': 'Pakistan', '466': 'Qatar', '470': 'UAE', '471': 'UAE',
  '477': 'Hong Kong', '503': 'Australia', '512': 'New Zealand', '525': 'Indonesia',
  '533': 'Malaysia', '538': 'Marshall Islands', '548': 'Philippines',
  '563': 'Singapore', '564': 'Singapore', '565': 'Singapore', '566': 'Singapore',
  '567': 'Thailand', '574': 'Vietnam', '601': 'South Africa', '622': 'Egypt',
  '636': 'Liberia', '637': 'Liberia', '657': 'Nigeria', '667': 'Sierra Leone',
  '710': 'Brazil', '725': 'Chile',
};

export function flagFromMmsi(mmsi: string): string | null {
  const clean = mmsi.trim();
  if (clean.length < 3) return null;
  return MID_TABLE[clean.slice(0, 3)] ?? null;
}
