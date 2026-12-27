/** Dark only. GitHub dark surfaces, hot pink accent, Spotify-style density. */
export const C = {
  bg: '#0D1117',
  surface: '#161B22',
  surface2: '#21262D',
  surface3: '#2D333B',
  border: '#30363D',
  hairline: '#21262D',
  text: '#E6EDF3',
  muted: '#8B949E',
  faint: '#6E7681',
  accent: '#FF2D87',
  accentPressed: '#E0186F',
  accentSoft: 'rgba(255, 45, 135, 0.14)',
  onAccent: '#FFFFFF',
  positive: '#3FB950',
  positiveSoft: 'rgba(63, 185, 80, 0.14)',
  negative: '#F85149',
  negativeSoft: 'rgba(248, 81, 73, 0.14)',
  warning: '#D29922',
  warningSoft: 'rgba(210, 153, 34, 0.14)',
  overlay: 'rgba(1, 4, 9, 0.7)',
};

export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };

export const R = { sm: 6, md: 10, lg: 14, pill: 999 };

export const T = {
  hero: { fontSize: 44, fontWeight: '800' as const, letterSpacing: -1.2, color: C.text },
  h1: { fontSize: 28, fontWeight: '800' as const, letterSpacing: -0.6, color: C.text },
  h2: { fontSize: 20, fontWeight: '700' as const, letterSpacing: -0.3, color: C.text },
  h3: { fontSize: 16, fontWeight: '700' as const, color: C.text },
  body: { fontSize: 15, fontWeight: '500' as const, color: C.text },
  sub: { fontSize: 13, fontWeight: '500' as const, color: C.muted },
  caption: { fontSize: 12, fontWeight: '600' as const, color: C.faint },
  label: { fontSize: 12, fontWeight: '700' as const, color: C.muted, letterSpacing: 0.8, textTransform: 'uppercase' as const },
};

export const WALLET_COLORS = ['#E3B341', '#58A6FF', '#FF7EB6', '#A371F7', '#39C5CF', '#56D364', '#F0883E', '#FF2D87', '#8B949E', '#DB61A2', '#79C0FF', '#D2A8FF'];

export const WALLET_ICONS = [
  'wallet', 'hand-heart', 'home-variant', 'party-popper', 'rocket-launch', 'flag-checkered', 'piggy-bank', 'airplane', 'car', 'school',
  'heart-pulse', 'gift', 'ring', 'baby-carriage', 'gamepad-variant', 'dumbbell', 'book-open-variant', 'palette', 'briefcase', 'shield-check',
  'star', 'leaf', 'paw', 'music', 'camera', 'laptop', 'cash-multiple', 'diamond-stone',
];

export const CATEGORY_ICONS = [
  'cart', 'silverware-fork-knife', 'coffee', 'moped', 'car', 'gas-station', 'home-city', 'lightning-bolt', 'cellphone', 'medical-bag',
  'dumbbell', 'content-cut', 'shopping', 'tshirt-crew', 'laptop', 'sofa', 'movie-open', 'repeat', 'airplane', 'school',
  'book-open-variant', 'gift', 'hand-heart', 'account-group', 'paw', 'bus', 'taxi', 'water', 'fire', 'wifi', 'pill',
  'glass-cocktail', 'gamepad-variant', 'music', 'baby-carriage', 'hammer-wrench', 'flower', 'cake-variant', 'dots-horizontal',
];

/** Converts #RRGGBB to rgba with alpha. */
export function tint(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
