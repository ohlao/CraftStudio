import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCraftUiTheme, buildCraftStudioThemeVars, mapCraftUiOptions } from './craftUiBridge.js';

test('craftUiBridge resolves Ink dark defaults cleanly', () => {
  const { opts, uiVars, studioVars } = buildCraftStudioThemeVars({
    theme: 'dark',
    appearance: { design: 'geist', palette: 'neutral-black', font: 'geist', density: 'comfortable' }
  });
  assert.equal(opts.mode, 'dark');
  assert.equal(opts.design, 'geist');
  assert.equal(opts.palette, 'neutral-black');
  assert.equal(studioVars['--studio-stage-bg'], '#060608');
  assert.equal(studioVars['--studio-radius-card'], '8px');
  assert.ok(uiVars['--ui-canvas'], 'expected --ui-canvas token from @ai-design-system/tokens');
  assert.equal(studioVars['--studio-primary'], uiVars['--ui-accent']);
});

test('craftUiBridge resolves Paper (astryx + vermilion) light with warm washi grain and serif heading font', () => {
  const opts = mapCraftUiOptions({
    theme: 'light',
    appearance: { design: 'astryx', palette: 'vermilion', font: 'geist' }
  });
  assert.equal(opts.design, 'astryx');
  assert.equal(opts.palette, 'vermilion');
  assert.equal(opts.headingFont, 'noto-serif');
  const { studioVars } = buildCraftStudioThemeVars({
    theme: 'light',
    appearance: { design: 'astryx', palette: 'vermilion', font: 'geist' }
  });
  assert.equal(studioVars['--studio-stage-bg'], '#efe9dc');
  assert.match(studioVars['--glisse-ambient'], /data:image\/svg\+xml/);
});

test('applyCraftUiTheme writes datasets and CSS custom properties onto a root element', () => {
  const props = new Map();
  const classes = new Set();
  const mockRoot = {
    dataset: {},
    classList: { add: (name) => classes.add(name) },
    style: {
      colorScheme: '',
      setProperty: (k, v) => props.set(k, v)
    }
  };
  const opts = applyCraftUiTheme(mockRoot, {
    theme: 'light',
    appearance: { design: 'astryx', palette: 'vermilion', font: 'editorial', density: 'compact', fontSize: 16 }
  });
  assert.equal(opts.mode, 'light');
  assert.equal(classes.has('ui-theme'), true);
  assert.equal(mockRoot.dataset.studioSkin, 'paper');
  assert.equal(mockRoot.dataset.uiDesign, 'astryx');
  assert.equal(mockRoot.dataset.uiPalette, 'vermilion');
  assert.equal(mockRoot.dataset.uiDensity, 'compact');
  assert.equal(mockRoot.style.colorScheme, 'light');
  assert.equal(props.get('--studio-stage-bg'), '#efe9dc');
  assert.ok(props.has('--ui-font-heading'));
});
