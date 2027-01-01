import { resolveTokens, toCssVars } from '@ai-design-system/tokens';

const FONT_TO_CRAFTUI = Object.freeze({
  geist: 'geist',
  system: 'system',
  editorial: 'noto-serif',
  mono: 'plex-mono'
});

const VALID_CRAFTUI_DESIGNS = new Set([
  'base', 'ios', 'glass', 'material', 'geist', 'carbon',
  'atelier', 'astryx', 'brutal', 'nexus', 'bento', 'obsidian'
]);

const VALID_CRAFTUI_PALETTES = new Set([
  'default', 'cobalt', 'iris', 'dream-pink', 'powder-blue', 'yellow-violet',
  'jade', 'black-gold', 'neutral-black', 'glacier', 'vermilion', 'mineral',
  'google', 'ios', 'pop', 'nexus', 'bento', 'obsidian', 'liquid-glass',
  'wasteland-industrial', 'workspace', 'warm'
]);

const PAPER_GRAIN_SVG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='64' height='64' filter='url(%23n)' opacity='0.032'/%3E%3C/svg%3E")`;

export function mapCraftUiOptions({ theme = 'dark', appearance = {} } = {}) {
  const mode = theme === 'light' ? 'light' : 'dark';
  const rawDesign = String(appearance?.design || 'geist');
  const rawPalette = String(appearance?.palette || 'neutral-black');
  const design = VALID_CRAFTUI_DESIGNS.has(rawDesign) ? rawDesign : 'geist';
  const palette = VALID_CRAFTUI_PALETTES.has(rawPalette) ? rawPalette : 'neutral-black';
  const density = appearance?.density === 'compact' ? 'compact' : 'comfortable';
  const font = FONT_TO_CRAFTUI[appearance?.font] || 'geist';
  const headingFont = design === 'astryx' && font !== 'plex-mono' ? 'noto-serif' : font;
  const motion = design === 'geist' || design === 'astryx' ? 'crisp' : 'standard';
  return { mode, design, palette, density, font, headingFont, motion };
}

export function buildCraftStudioThemeVars({ theme = 'dark', appearance = {} } = {}) {
  const opts = mapCraftUiOptions({ theme, appearance });
  const uiVars = toCssVars(opts);
  const t = resolveTokens(opts);
  const isDark = opts.mode === 'dark';
  const isGlass = opts.design === 'ios' || opts.design === 'glass';
  const isPaper = opts.design === 'astryx';
  const isInk = opts.design === 'geist';

  const panelRadius = isInk ? '10px' : isPaper ? '16px' : (t['panel-radius'] || '16px');
  const cardRadius = isInk ? '8px' : isPaper ? '12px' : (t.radius || '12px');
  const fieldRadius = isInk ? '7px' : isPaper ? '8px' : (t['radius-md'] || '9px');
  const controlRadius = isInk ? '7px' : isPaper ? '8px' : (isGlass ? '999px' : (t.radius || '9px'));

  const hairline = isDark
    ? (isInk ? 'rgba(255, 255, 255, 0.08)' : isPaper ? 'rgba(242, 234, 220, 0.10)' : 'rgba(255, 255, 255, 0.10)')
    : (isInk ? 'rgba(10, 10, 12, 0.08)' : isPaper ? 'rgba(39, 31, 26, 0.10)' : 'rgba(15, 23, 42, 0.08)');
  const hairlineStrong = isDark
    ? (isInk ? 'rgba(255, 255, 255, 0.15)' : isPaper ? 'rgba(242, 234, 220, 0.18)' : 'rgba(255, 255, 255, 0.18)')
    : (isInk ? 'rgba(10, 10, 12, 0.16)' : isPaper ? 'rgba(39, 31, 26, 0.18)' : 'rgba(15, 23, 42, 0.15)');

  const stageBg = isDark
    ? (isInk ? '#060608' : isPaper ? '#14110e' : t.canvas)
    : (isInk ? '#f4f4f6' : isPaper ? '#efe9dc' : t.canvas);

  const surfaceHover = isDark
    ? 'rgba(255, 255, 255, 0.065)'
    : 'rgba(15, 18, 26, 0.045)';

  const ambientBg = isPaper
    ? `${PAPER_GRAIN_SVG}, ${t.canvas}`
    : isGlass
      ? (isDark
        ? `radial-gradient(ellipse 68% 46% at 50% 0%, color-mix(in srgb, ${t.accent} 10%, transparent), transparent 60%), ${t.canvas}`
        : `radial-gradient(ellipse 68% 46% at 50% 0%, color-mix(in srgb, ${t.accent} 7%, transparent), transparent 60%), ${t.canvas}`)
      : t.canvas;

  const studioVars = {
    '--studio-bg': t.canvas,
    '--studio-stage-bg': stageBg,
    '--studio-grid': isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(15, 23, 42, 0.055)',
    '--studio-surface': isGlass ? `color-mix(in srgb, ${t.surface} 86%, transparent)` : t.surface,
    '--studio-surface-strong': isGlass ? `color-mix(in srgb, ${t.surface} 94%, transparent)` : t.surface,
    '--studio-surface-solid': t.surface,
    '--studio-surface-soft': t.soft,
    '--studio-surface-hover': surfaceHover,
    '--studio-input-solid': isDark ? t.raised : t.surface,
    '--studio-text': t.text,
    '--studio-text-strong': isDark ? '#ffffff' : t.text,
    '--studio-muted': t.muted,
    '--studio-border': hairline,
    '--studio-border-strong': hairlineStrong,
    '--studio-primary': t.accent,
    '--studio-primary-strong': t.accent,
    '--studio-cta-bg': t.accent,
    '--studio-cta-hover': isDark
      ? `color-mix(in srgb, ${t.accent} 88%, #ffffff)`
      : `color-mix(in srgb, ${t.accent} 86%, #000000)`,
    '--studio-on-primary': t['on-accent'],
    '--studio-accent': t.accent,
    '--studio-accent-soft': t['accent-soft'],
    '--studio-info': t.info,
    '--studio-success': t.success,
    '--studio-warning': t.warning,
    '--studio-danger': t.danger,
    '--studio-on-dark': '#ffffff',
    '--studio-shadow': t['overlay-shadow'] || t['shadow-lg'],
    '--studio-shadow-soft': t['shadow-sm'] || 'none',
    '--studio-overlay-scrim': t.backdrop,
    '--studio-focus': `0 0 0 2px color-mix(in srgb, ${t.accent} 22%, transparent)`,
    '--glisse-ambient': ambientBg,
    '--glisse-surface-elevated': isDark ? t.raised : t.surface,
    '--glisse-surface-pill': isDark ? t.soft : t.soft,
    '--glisse-glass-border': hairline,
    '--glisse-glass-border-subtle': hairline,
    '--glisse-glass-rim': isGlass
      ? (isDark ? 'inset 0 1px 0 rgba(255, 255, 255, 0.08)' : 'inset 0 1px 0 rgba(255, 255, 255, 0.65)')
      : 'none',
    '--glisse-blur-panel': isGlass ? 'blur(16px) saturate(1.2)' : 'none',
    '--glisse-blur-control': isGlass ? 'blur(10px) saturate(1.15)' : 'none',
    '--studio-radius-panel': panelRadius,
    '--studio-radius-card': cardRadius,
    '--studio-radius-field': fieldRadius,
    '--studio-radius-control': controlRadius,
    '--studio-font-sans': t['font-sans'],
    '--studio-font-display': t['font-heading'] || t['font-sans'],
    '--studio-font-mono': t['font-mono'],
    '--ias-bg': t.canvas,
    '--ias-canvas-bg': stageBg,
    '--ias-surface': t.surface,
    '--ias-surface-muted': t.soft,
    '--ias-surface-raised': t.raised,
    '--ias-ink': t.text,
    '--ias-copy': t.muted,
    '--ias-muted': t.muted,
    '--ias-line': hairline,
    '--ias-line-subtle': hairline,
    '--ias-line-strong': hairlineStrong,
    '--ias-accent': t.accent,
    '--ias-accent-strong': t.accent,
    '--ias-accent-soft': t['accent-soft']
  };

  return { opts, uiVars, studioVars };
}

export function applyCraftUiTheme(root, { theme = 'dark', appearance = {} } = {}) {
  if (!root || !root.style) return null;
  const { opts, uiVars, studioVars } = buildCraftStudioThemeVars({ theme, appearance });
  root.classList.add('ui-theme');
  root.dataset.theme = opts.mode;
  root.dataset.iasTheme = opts.mode;
  root.dataset.uiMode = opts.mode;
  root.dataset.uiDesign = opts.design;
  root.dataset.uiPalette = opts.palette;
  root.dataset.uiFont = appearance?.font || 'geist';
  root.dataset.uiDensity = opts.density;
  root.dataset.studioSkin = opts.design === 'astryx' ? 'paper' : opts.design === 'geist' ? 'ink' : 'glisse';
  root.style.colorScheme = opts.mode;
  root.style.setProperty('--studio-font-scale', String((Number(appearance?.fontSize) || 15) / 15));
  for (const [key, value] of Object.entries(uiVars)) {
    root.style.setProperty(key, value);
  }
  for (const [key, value] of Object.entries(studioVars)) {
    root.style.setProperty(key, value);
  }
  return opts;
}
