/**
 * Built-in guesses for well-known merchants in Egypt, used only until you label a
 * merchant yourself (your own labels always win). Category/wallet names match the
 * defaults; if you've renamed them, the hint is simply skipped.
 */
export interface MerchantHint {
  pattern: RegExp;
  category: string;
  wallet?: string;
  title?: string;
}

export const MERCHANT_HINTS: MerchantHint[] = [
  { pattern: /^بيت ا\S* و\S*|BAIT EL ?ZAKAT|بيت الزكاة/i, category: 'Charity', wallet: 'Donations', title: 'Beit El Zakat' },
  { pattern: /مستشفى|HOSPITAL|PHARMAC|صيدلي|SEIF PHARM|EZABY|العزبي/i, category: 'Health' },
  { pattern: /TALABAT|ELMENUS|BREADFAST|INSTASHOP|RABBIT/i, category: 'Delivery' },
  { pattern: /CARREFOUR|SPINNEYS|HYPER ?ONE|KHEIR ZAMAN|GOMLA|METRO MARKET|SEOUDI|OSCAR|AWLAD RAGAB|جملة ماركت/i, category: 'Groceries' },
  { pattern: /\bUBER\b|CAREEM|INDRIVE|DIDI|SWVL/i, category: 'Transport' },
  { pattern: /\bSHELL\b|TOTAL ?ENERGIES|\bMOBIL\b|WATANIA|CHILLOUT|EMARAT MISR/i, category: 'Fuel' },
  { pattern: /شحن موبايل|^شحن|WE MOBILE|VODAFONE|ORANGE|ETISALAT|E& |WE FBB|TE DATA/i, category: 'Phone & internet' },
  {
    pattern: /YOUTUBE|GOOGLE (TV|ONE|PLAY|STORAGE)|NETFLIX|SPOTIFY|ANGHAMI|SHAHID|WATCH IT|OSN|AMAZON PRIME|APPLE\.COM|ICLOUD|ANTHROPIC|CLAUDE|OPENAI|CHATGPT|CURSOR|OPENROUTER|GITHUB|GOOGLE CLOUD|CONVEX/i,
    category: 'Subscriptions',
  },
  { pattern: /AMAZON|NOON|ALIEXPRESS|SHEIN|TEMU|JUMIA/i, category: 'Shopping' },
  { pattern: /STARBUCKS|COSTA|CILANTRO|TIM HORTONS|DUNKIN|BEANO/i, category: 'Coffee' },
  { pattern: /MCDONALD|KFC|BURGER KING|HARDEE|PIZZA|BUFFALO|DOMINO|PAPA JOHN|SUSHI|ELTAYEBY|KOSHARY|ABOU TAREK/i, category: 'Dining out' },
  { pattern: /EPIC ?GAMES|STEAM|PLAYSTATION|XBOX|NINTENDO|CINEMA|VOX|IMAX/i, category: 'Entertainment' },
  { pattern: /GYM|FITNESS|GOLD'?S|SAMIA ALLOUBA|ZED/i, category: 'Fitness' },
  { pattern: /UDEMY|COURSERA|ACADEMY|ACADEMIE|الاكاديمي|UNIVERSITY|SCHOOL/i, category: 'Education' },
];

export function findHint(merchant: string | null): MerchantHint | null {
  if (!merchant) return null;
  return MERCHANT_HINTS.find((h) => h.pattern.test(merchant)) ?? null;
}
