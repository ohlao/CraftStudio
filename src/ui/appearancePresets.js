export const APPEARANCE_BUNDLES = Object.freeze([
  {
    id: 'ink-dark',
    design: 'geist',
    palette: 'neutral-black',
    mode: 'dark',
    labelKey: 'appearance.bundleGeistDark',
    fallbackLabel: '墨界 · Ink 深空',
    badge: 'Ink',
    swatches: ['#060608', '#f4f4f6'],
    glass: false
  },
  {
    id: 'paper-light',
    design: 'astryx',
    palette: 'vermilion',
    mode: 'light',
    labelKey: 'appearance.bundlePaperLight',
    fallbackLabel: '素构 · Paper 纸墨',
    badge: 'Paper',
    swatches: ['#f4efe4', '#b83828'],
    glass: false
  },
  {
    id: 'ink-light',
    design: 'geist',
    palette: 'neutral-black',
    mode: 'light',
    labelKey: 'appearance.bundleInkLight',
    fallbackLabel: '墨界 · Ink 纯白',
    badge: 'Light',
    swatches: ['#f8f8fa', '#111115'],
    glass: false
  },
  {
    id: 'paper-dark',
    design: 'astryx',
    palette: 'vermilion',
    mode: 'dark',
    labelKey: 'appearance.bundlePaperDark',
    fallbackLabel: '素构 · Paper 夜墨',
    badge: 'Night',
    swatches: ['#16120f', '#e37e6b'],
    glass: false
  },
  {
    id: 'liquid-black-gold',
    design: 'glass',
    palette: 'black-gold',
    mode: 'dark',
    labelKey: 'appearance.bundleBlackGold',
    fallbackLabel: '霜降 · 黑金流光',
    badge: '24K',
    swatches: ['#080705', '#dcc080'],
    glass: true
  },
  {
    id: 'ios-liquid-glass',
    design: 'ios',
    palette: 'ios',
    mode: 'light',
    labelKey: 'appearance.bundleIosLight',
    fallbackLabel: '液态 · 浅色玻璃',
    badge: 'Liquid',
    swatches: ['#eef3fc', '#0a4ec2'],
    glass: true
  }
]);

export const APPEARANCE_DESIGNS = Object.freeze([
  { value: 'geist', labelKey: 'appearance.designGeist', fallbackLabel: 'Ink · 墨界黑白', descKey: 'appearance.designGeistDesc', fallbackDesc: '零干扰黑白暗房与精密发丝结构' },
  { value: 'astryx', labelKey: 'appearance.designAstryx', fallbackLabel: 'Paper · 素构纸墨', descKey: 'appearance.designAstryxDesc', fallbackDesc: '宣纸肌理、衬线标题与朱印按压质感' },
  { value: 'ios', labelKey: 'appearance.designIos', fallbackLabel: 'Liquid · 液态玻璃', descKey: 'appearance.designIosDesc', fallbackDesc: '通透折射与悬浮胶囊控件' },
  { value: 'glass', labelKey: 'appearance.designGlass', fallbackLabel: 'Frost · 霜降磨砂', descKey: 'appearance.designGlassDesc', fallbackDesc: '冷感磨砂与微光描边' },
  { value: 'material', labelKey: 'appearance.designMaterial', fallbackLabel: 'Tonal · 质感层级', descKey: 'appearance.designMaterialDesc', fallbackDesc: '无框色调分层与柔和立体浮影' },
  { value: 'atelier', labelKey: 'appearance.designAtelier', fallbackLabel: 'Atelier · 织光展陈', descKey: 'appearance.designAtelierDesc', fallbackDesc: '暖调展陈与舒展视觉韵律' }
]);

export const APPEARANCE_PALETTES = Object.freeze([
  { value: 'neutral-black', labelKey: 'appearance.paletteNeutral', fallbackLabel: '炭墨黑白', swatch: '#18181b' },
  { value: 'vermilion', labelKey: 'appearance.paletteVermilion', fallbackLabel: '和纸朱印', swatch: '#b83828' },
  { value: 'black-gold', labelKey: 'appearance.paletteBlackGold', fallbackLabel: '鎏金黑曜', swatch: '#d4af37' },
  { value: 'jade', labelKey: 'appearance.paletteJade', fallbackLabel: '翡翠青', swatch: '#35765d' },
  { value: 'mineral', labelKey: 'appearance.paletteMineral', fallbackLabel: '莫兰迪石青', swatch: '#355a66' },
  { value: 'ios', labelKey: 'appearance.paletteIos', fallbackLabel: '晴空蓝', swatch: '#0a4ec2' },
  { value: 'glacier', labelKey: 'appearance.paletteGlacier', fallbackLabel: '冰川蓝', swatch: '#0e63e5' },
  { value: 'iris', labelKey: 'appearance.paletteIris', fallbackLabel: '暮光紫', swatch: '#675bb2' }
]);

export const APPEARANCE_FONTS = Object.freeze([
  { value: 'geist', labelKey: 'appearance.fontGeist', fallbackLabel: '极简现代', sample: 'Aa' },
  { value: 'system', labelKey: 'appearance.fontSystem', fallbackLabel: '系统原生', sample: 'Aa' },
  { value: 'editorial', labelKey: 'appearance.fontEditorial', fallbackLabel: '雅致衬线', sample: '文' },
  { value: 'mono', labelKey: 'appearance.fontMono', fallbackLabel: '极客等宽', sample: '01' }
]);

export const APPEARANCE_DENSITIES = Object.freeze([
  { value: 'comfortable', labelKey: 'appearance.densityComfortable', fallbackLabel: '舒适留白', descKey: 'appearance.densityComfortableDesc', fallbackDesc: '均衡舒展比例' },
  { value: 'compact', labelKey: 'appearance.densityCompact', fallbackLabel: '紧凑高效', descKey: 'appearance.densityCompactDesc', fallbackDesc: '高密多行视野' }
]);

export const APPEARANCE_FONT_STOPS = Object.freeze([
  { value: 13, labelKey: 'appearance.sizeXs', fallbackLabel: '精巧' },
  { value: 14, labelKey: 'appearance.sizeSm', fallbackLabel: '紧凑' },
  { value: 15, labelKey: 'appearance.sizeMd', fallbackLabel: '标准' },
  { value: 16, labelKey: 'appearance.sizeLg', fallbackLabel: '舒展' },
  { value: 17, labelKey: 'appearance.sizeXl', fallbackLabel: '偏大' },
  { value: 18, labelKey: 'appearance.size2xl', fallbackLabel: '大号' }
]);

export function formatFontSizeLabel(value, t) {
  const stop = APPEARANCE_FONT_STOPS.find((item) => item.value === value);
  if (stop) return t(stop.labelKey, stop.fallbackLabel);
  return `${value}px`;
}
