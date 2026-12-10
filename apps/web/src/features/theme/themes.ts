export type ThemeMode = 'dark' | 'light';

export type ThemeDefinition = {
  id: string;
  name: string;
  mode: ThemeMode;
  description: string;
  /** Background, section, surface, raised surface, text, accent, accent text. */
  colors: readonly [string, string, string, string, string, string, string];
  signature?: boolean;
  /** Shown under its own tab in the picker (instead of Dark / Light). */
  group?: 'professional' | 'vibrant';
};

const vivid = (id: string, name: string, mode: ThemeMode, description: string, colors: ThemeDefinition['colors']): ThemeDefinition =>
  ({ id, name, mode, description, colors, group: 'vibrant' });

/** The "Signature preset" button: this theme, glass effect off. */
export const SIGNATURE_THEME_ID = 'pro-terracotta';

const pro = (id: string, name: string, mode: ThemeMode, description: string, colors: ThemeDefinition['colors']): ThemeDefinition =>
  ({ id, name, mode, description, colors, group: 'professional', ...(id === SIGNATURE_THEME_ID && { signature: true }) });

/** Keep palette values together so the picker, persistence and CSS variables
 * share one source of truth. */
export const THEMES: readonly ThemeDefinition[] = [
  { id: 'dark', name: 'Dark', mode: 'dark', description: 'Dark theme for comfortable viewing in low light', colors: ['#020817', '#030e26', '#04112f', '#1d2839', '#f8fafc', '#3c83f6', '#020817'] },
  { id: 'onyx', name: 'Onyx', mode: 'dark', description: 'Deep obsidian black with sleek metallic platinum accents', colors: ['#0a0a0a', '#121212', '#171717', '#1f1f1f', '#f5f5f5', '#adb6c2', '#0a0a0a'] },
  { id: 'light', name: 'Light', mode: 'light', description: 'Clean light theme for bright environments', colors: ['#ffffff', '#fafafa', '#f5f5f5', '#edf2f7', '#020817', '#3c83f6', '#ffffff'] },
  { id: 'ocean', name: 'Ocean', mode: 'dark', description: 'Cool blue theme inspired by deep ocean waters', colors: ['#0a181f', '#0f242e', '#14303d', '#0f363d', '#ccffff', '#00ffff', '#0a181f'] },
  { id: 'sunset', name: 'Sunset', mode: 'dark', description: 'Warm orange-red theme inspired by evening skies', colors: ['#1d100c', '#2b1812', '#392118', '#392313', '#ffe6cc', '#ff7033', '#ffe6cc'] },
  { id: 'forest', name: 'Forest', mode: 'dark', description: 'Natural green theme inspired by deep forests', colors: ['#0e1b0e', '#152815', '#1d351d', '#173617', '#e0ebe0', '#33cc33', '#0e1b0e'] },
  { id: 'lime', name: 'Lime', mode: 'dark', description: 'Vibrant lime green theme for energy and focus', colors: ['#171d0c', '#232b12', '#2e3918', '#2d3913', '#e7ebe0', '#bbff33', '#171d0c'] },
  { id: 'purple', name: 'Purple', mode: 'dark', description: 'Rich purple theme for creativity and elegance', colors: ['#140c1d', '#1f122b', '#291839', '#261339', '#e6e0eb', '#9947eb', '#140c1d'] },
  { id: 'rose', name: 'Rose', mode: 'dark', description: 'Soft rose theme with warm pink undertones', colors: ['#1b0e10', '#281518', '#351d21', '#36171c', '#ebe0e2', '#eb4763', '#1b0e10'] },
  { id: 'amber', name: 'Amber', mode: 'dark', description: 'Golden amber theme for warmth and comfort', colors: ['#1d180c', '#2b2512', '#393118', '#393013', '#ebe8e0', '#ffcc33', '#1d180c'] },
  { id: 'slate', name: 'Slate', mode: 'dark', description: 'Cool slate theme for professional environments', colors: ['#0f1419', '#171d26', '#1f2733', '#192434', '#e2e5e9', '#5c8fd6', '#0f1419'] },
  { id: 'lavender-light', name: 'Lavender Light', mode: 'light', description: 'Soft lavender theme with gentle purple tones', colors: ['#f7f5ff', '#ebe8fc', '#edebfa', '#e5e2f3', '#22212c', '#664de6', '#f7f5ff'] },
  { id: 'mint-light', name: 'Mint Light', mode: 'light', description: 'Fresh mint green theme for a clean feel', colors: ['#f5fffa', '#e8fcf2', '#ebfaf2', '#e2f3eb', '#1f2e26', '#22c373', '#f5fffa'] },
  { id: 'peach-light', name: 'Peach Light', mode: 'light', description: 'Warm peach theme with soft orange undertones', colors: ['#fff8f5', '#fcefe8', '#faf0eb', '#f3e8e2', '#2e241f', '#f28c5a', '#fff8f5'] },
  { id: 'sky-light', name: 'Sky Light', mode: 'light', description: 'Bright sky blue theme like a clear day', colors: ['#f5fcff', '#e8f6fc', '#ebf5fa', '#e2edf3', '#1f292e', '#25aff4', '#f5fcff'] },
  { id: 'coral-light', name: 'Coral Light', mode: 'light', description: 'Vibrant coral theme with warm pink accents', colors: ['#fff5f7', '#fce8eb', '#faebed', '#f3e2e5', '#2e1f21', '#ed5e76', '#fff5f7'] },
  { id: 'lemon-light', name: 'Lemon Light', mode: 'light', description: 'Bright lemon yellow theme for energy and focus', colors: ['#fffff5', '#fcfce8', '#fafaeb', '#f3f3e2', '#2e2e1f', '#f2f20d', '#2e2e1f'] },
  { id: 'steel-blue', name: 'Steel Blue', mode: 'dark', description: 'Sophisticated steel blue with grayish undertones', colors: ['#0f1419', '#171f26', '#171f26', '#1b2632', '#e2e6e9', '#70a6db', '#0f1419'] },
  { id: 'steel-blue-light', name: 'Steel Blue Light', mode: 'light', description: 'Light steel blue perfect for professional environments', colors: ['#f8fafc', '#eef2f6', '#f1f5f8', '#e6ebf0', '#1d2630', '#70a6db', '#f8fafc'] },
  { id: 'dusty-blue', name: 'Dusty Blue', mode: 'dark', description: 'Muted dusty blue with vintage charm', colors: ['#101418', '#181e25', '#181e25', '#1d2530', '#e2e5e9', '#6190d1', '#101418'] },
  { id: 'dusty-blue-light', name: 'Dusty Blue Light', mode: 'light', description: 'Soft dusty blue for elegant light themes', colors: ['#f8fafc', '#eff2f5', '#f2f4f8', '#e7eaef', '#1f252e', '#6190d1', '#f8fafc'] },
  { id: 'powder-blue', name: 'Powder Blue', mode: 'dark', description: 'Gentle powder blue with calming vibes', colors: ['#0e161b', '#152228', '#152228', '#192b34', '#e1e7ea', '#67bbe4', '#0e161b'] },
  { id: 'powder-blue-light', name: 'Powder Blue Light', mode: 'light', description: 'Soft powder blue for serene light environments', colors: ['#f8fbfc', '#eef4f7', '#f1f6f9', '#e4edf1', '#1d2930', '#67bbe4', '#f8fbfc'] },
  { id: 'midnight-purple', name: 'Midnight Purple', mode: 'dark', description: 'Deep purple with midnight blue undertones', colors: ['#0b0811', '#140f1f', '#171122', '#1b122b', '#f2f1f4', '#8c5af2', '#0b0811'] },
  { id: 'emerald-dark', name: 'Emerald Dark', mode: 'dark', description: 'Rich emerald green with sophisticated elegance', colors: ['#08160d', '#0e2516', '#112c1a', '#0f331b', '#e8eeea', '#3cdd71', '#08160d'] },
  { id: 'emerald-light', name: 'Emerald Light', mode: 'light', description: 'Fresh emerald green for vibrant light themes', colors: ['#f3fcf6', '#e8f7ed', '#e9f7ed', '#e0f0e5', '#15281c', '#26d962', '#f3fcf6'] },
  { id: 'crimson-dark', name: 'Crimson Dark', mode: 'dark', description: 'Bold crimson red for striking designs', colors: ['#1b090c', '#2a0e13', '#361218', '#390e15', '#eee8e9', '#f91f44', '#1b090c'] },
  { id: 'teal-dark', name: 'Teal Dark', mode: 'dark', description: 'Sophisticated teal with balanced vibes', colors: ['#0b1918', '#112725', '#153230', '#123633', '#e8eeed', '#20dfcf', '#0b1918'] },
  { id: 'teal-light', name: 'Teal Light', mode: 'light', description: 'Light teal for calm and serene interfaces', colors: ['#f3fcfb', '#e9f7f5', '#e9f7f5', '#e0f0ef', '#172625', '#22c3b6', '#f3fcfb'] },
  { id: 'gold-dark', name: 'Gold Dark', mode: 'dark', description: 'Luxurious gold with dark sophisticated background', colors: ['#1b160e', '#282215', '#2e2719', '#362b17', '#ebe7e0', '#f5b83d', '#1b160e'] },
  { id: 'burgundy-dark', name: 'Burgundy Dark', mode: 'dark', description: 'Deep burgundy for elegant and refined look', colors: ['#180c10', '#261219', '#2d161d', '#34141e', '#e9e2e4', '#cc3366', '#180c10'] },
  { id: 'indigo-dark', name: 'Indigo Dark', mode: 'dark', description: 'Deep indigo blue for creative professionals', colors: ['#080b16', '#0e1225', '#11152c', '#0f1533', '#eaebf0', '#5a73f2', '#080b16'] },
  { id: 'indigo-light', name: 'Indigo Light', mode: 'light', description: 'Soft indigo light theme for creativity', colors: ['#f7f8fd', '#eceef9', '#eceef9', '#e3e6f2', '#1b1f32', '#4d66e6', '#f7f8fd'] },
  { id: 'saffron-dark', name: 'Saffron Dark', mode: 'dark', description: 'Warm saffron orange with dark elegance', colors: ['#19120b', '#271c11', '#2e2114', '#362412', '#e9e6e2', '#ff8c1a', '#19120b'] },
  { id: 'sage-dark', name: 'Sage Dark', mode: 'dark', description: 'Muted sage green for calming interfaces', colors: ['#11190f', '#1a2617', '#1e2d1b', '#1f321b', '#dee3dd', '#5eb34d', '#11190f'] },
  { id: 'sage-light', name: 'Sage Light', mode: 'light', description: 'Soft sage green for peaceful light themes', colors: ['#f5faf4', '#ecf5ea', '#ecf5ea', '#e4eee2', '#212e1f', '#50a63f', '#f5faf4'] },
  // Professional palettes: calm backgrounds with one confident accent, made for long working days.
  pro('pro-corporate-navy', 'Corporate Navy', 'light', 'Crisp white with classic navy, for a banking-grade look', ['#f6f8fb', '#eaeff5', '#eef2f7', '#e2e8f0', '#14213d', '#1f3a68', '#ffffff']),
  pro('pro-terracotta', 'Terracotta Sand', 'light', 'Warm sand with earthy terracotta accents', ['#fbf7f2', '#f3ebe1', '#f6efe6', '#ece2d5', '#2b211b', '#b4502f', '#ffffff']),
  pro('pro-olive', 'Olive Grove', 'light', 'Soft ivory with muted olive green', ['#f7f8f2', '#eceee2', '#f0f2e8', '#e3e6d6', '#23271a', '#5f7032', '#ffffff']),
  pro('pro-ink-mint', 'Ink & Mint', 'light', 'Fresh mint whites with deep green ink', ['#f4faf8', '#e6f3ef', '#ebf5f2', '#dceee8', '#132a26', '#0f7f63', '#ffffff']),
  pro('pro-plum-linen', 'Plum Linen', 'light', 'Linen tones with a refined plum accent', ['#faf6f9', '#f0e8ee', '#f4edf2', '#e9dee6', '#2a1a26', '#7b2e66', '#ffffff']),
  pro('pro-sapphire', 'Sapphire Mist', 'light', 'Airy blue-grey with a strong sapphire', ['#f5f8fe', '#e7eefb', '#ecf2fc', '#dde6f6', '#111c33', '#2457c5', '#ffffff']),
  pro('pro-mocha', 'Mocha Cream', 'light', 'Creamy neutrals with rich mocha brown', ['#faf7f3', '#f0e9e1', '#f4eee7', '#e8dfd4', '#2a2019', '#7a5236', '#ffffff']),
  pro('pro-coral-navy', 'Coral & Navy', 'light', 'Navy text with a lively coral highlight', ['#fdf7f5', '#f5e9e5', '#f8eeea', '#eee0db', '#1b2540', '#c94f30', '#ffffff']),
  pro('pro-nordic', 'Nordic Grey', 'light', 'Quiet Scandinavian greys with slate blue', ['#f6f7f8', '#eceef0', '#f0f2f4', '#e2e5e9', '#1e2328', '#4a6274', '#ffffff']),
  pro('pro-sandstone-teal', 'Sandstone Teal', 'light', 'Sandstone background with a deep teal', ['#fbf8f1', '#f1ebdd', '#f5f0e4', '#e9e1cf', '#1f2a2a', '#137a7f', '#ffffff']),
  pro('pro-charcoal-gold', 'Charcoal Gold', 'dark', 'Charcoal black with polished gold', ['#121212', '#1a1a1a', '#1f1f1f', '#2a2722', '#f2ede3', '#d4a23c', '#121212']),
  pro('pro-midnight-navy', 'Midnight Navy', 'dark', 'Deep navy night with a clear blue', ['#0b1220', '#111a2e', '#152038', '#1b2944', '#e6ecf5', '#4f8cff', '#0b1220']),
  pro('pro-graphite-orange', 'Graphite Orange', 'dark', 'Graphite greys with a bold safety orange', ['#141516', '#1c1e20', '#222427', '#2b2d31', '#eceef0', '#ff7a2f', '#141516']),
  pro('pro-espresso', 'Espresso', 'dark', 'Dark roast browns with caramel', ['#16110e', '#201915', '#271f1a', '#30261f', '#efe6dd', '#c8875a', '#16110e']),
  pro('pro-deep-teal', 'Deep Teal', 'dark', 'Deep sea teal with a bright aqua', ['#0a1716', '#0f2220', '#132a28', '#183431', '#e3efed', '#2fb8a6', '#0a1716']),
  pro('pro-wine', 'Wine Cellar', 'dark', 'Dark wine tones with a rosé accent', ['#170b10', '#221117', '#2a151d', '#341a24', '#f1e4e9', '#d0507a', '#170b10']),
  pro('pro-pine-copper', 'Pine & Copper', 'dark', 'Pine green darkness with warm copper', ['#0d1511', '#132019', '#17281f', '#1d3127', '#e4ece7', '#d07a3f', '#0d1511']),
  pro('pro-royal-plum', 'Royal Plum', 'dark', 'Royal plum with soft violet light', ['#120d1a', '#1a1326', '#20182f', '#291e3b', '#ece6f5', '#a77bf0', '#120d1a']),
  pro('pro-steel-cyan', 'Steel Cyan', 'dark', 'Cool steel with an electric cyan', ['#0e1418', '#151d23', '#19232a', '#202c35', '#e3eaef', '#38bdf8', '#0e1418']),
  pro('pro-obsidian-lime', 'Obsidian Lime', 'dark', 'Obsidian black with a sharp lime', ['#0f110d', '#161a13', '#1b2017', '#23291d', '#e8eee2', '#a3e635', '#0f110d']),
  // Vibrant RGB palettes: saturated accents across the colour wheel.
  vivid('rgb-red', 'Signal Red', 'dark', 'Pure RGB red on near-black', ['#120808', '#1c0c0c', '#231010', '#2e1414', '#f6e9e9', '#ff2d2d', '#120808']),
  vivid('rgb-orange', 'Neon Orange', 'dark', 'Glowing orange on deep charcoal', ['#140d07', '#1e140b', '#26190e', '#312012', '#f7ede3', '#ff8a00', '#140d07']),
  vivid('rgb-yellow', 'Electric Yellow', 'dark', 'High-voltage yellow on graphite', ['#12110a', '#1b1a0f', '#222013', '#2c2a18', '#f5f3e1', '#ffe600', '#12110a']),
  vivid('rgb-lime', 'Acid Lime', 'dark', 'Acid lime green on black', ['#0d1208', '#141b0c', '#192210', '#202c14', '#ecf5e1', '#9dff00', '#0d1208']),
  vivid('rgb-green', 'Pure Green', 'dark', 'RGB green, clean and bright', ['#07120a', '#0b1b10', '#0e2214', '#122c1a', '#e3f6e8', '#00e676', '#07120a']),
  vivid('rgb-aqua', 'Aqua Glow', 'dark', 'Glowing aqua on deep sea black', ['#061212', '#0a1b1b', '#0d2222', '#112c2c', '#e1f6f6', '#00f0e0', '#061212']),
  vivid('rgb-cyan', 'Cyber Cyan', 'dark', 'Cyberpunk cyan on midnight', ['#060f14', '#0a171e', '#0d1d26', '#112531', '#e1f1f8', '#00c8ff', '#060f14']),
  vivid('rgb-blue', 'Pure Blue', 'dark', 'Saturated RGB blue on navy black', ['#070a16', '#0b1021', '#0e1429', '#131a36', '#e4e8f8', '#2f6bff', '#ffffff']),
  vivid('rgb-violet', 'Ultra Violet', 'dark', 'Ultra violet on deep indigo', ['#0d0816', '#140c21', '#191029', '#211536', '#eee6f8', '#8f3dff', '#ffffff']),
  vivid('rgb-magenta', 'Hot Magenta', 'dark', 'Hot magenta on dark plum', ['#140711', '#1e0b1a', '#260e21', '#31122b', '#f8e4f3', '#ff1fce', '#140711']),
  vivid('rgb-pink', 'Neon Pink', 'dark', 'Neon pink on midnight', ['#14080e', '#1e0c15', '#26101b', '#311423', '#f8e6ee', '#ff3d8b', '#14080e']),
  vivid('rgb-spectrum', 'Spectrum', 'dark', 'Black stage with a full-spectrum purple-pink', ['#0a0a0f', '#111118', '#16161f', '#1e1e2a', '#f0f0f6', '#c13dff', '#ffffff']),
  vivid('rgb-red-light', 'Red Pop', 'light', 'White with a punchy RGB red', ['#fff8f8', '#fdeaea', '#fff0f0', '#f8dede', '#2a0f0f', '#e01010', '#ffffff']),
  vivid('rgb-orange-light', 'Tangerine', 'light', 'Bright tangerine on warm white', ['#fffaf4', '#fdefe0', '#fff4e8', '#f8e3cc', '#2a1a0a', '#e86a00', '#ffffff']),
  vivid('rgb-yellow-light', 'Sunbeam', 'light', 'Sunbeam yellow with dark ink', ['#fffef2', '#fdf9d8', '#fffbe0', '#f6efbf', '#26230a', '#ffd400', '#26230a']),
  vivid('rgb-green-light', 'Leaf Pop', 'light', 'Vivid leaf green on bright white', ['#f5fff8', '#e2fbe9', '#ebfdf0', '#d3f3dc', '#0c2614', '#00a84f', '#ffffff']),
  vivid('rgb-cyan-light', 'Pool Cyan', 'light', 'Swimming-pool cyan on white', ['#f3fdff', '#dff6fb', '#e8fafd', '#cdeef6', '#082a33', '#0098c7', '#ffffff']),
  vivid('rgb-blue-light', 'Cobalt Pop', 'light', 'Cobalt blue on crisp white', ['#f6f8ff', '#e5ebff', '#edf1ff', '#d8e1fb', '#0c1433', '#1f4fff', '#ffffff']),
  vivid('rgb-violet-light', 'Grape Pop', 'light', 'Juicy violet on soft white', ['#faf6ff', '#efe5ff', '#f4edff', '#e3d6fa', '#1d0f33', '#7a1fff', '#ffffff']),
  vivid('rgb-magenta-light', 'Fuchsia Pop', 'light', 'Fuchsia magenta on blush white', ['#fff6fc', '#fde4f5', '#ffedf9', '#f6d3ea', '#2e0b23', '#d6009e', '#ffffff']),
];

export const DEFAULT_THEME_ID = 'pro-terracotta';

export function findTheme(id: string | null | undefined): ThemeDefinition {
  return THEMES.find((theme) => theme.id === id) ?? THEMES.find((theme) => theme.id === DEFAULT_THEME_ID)!;
}
