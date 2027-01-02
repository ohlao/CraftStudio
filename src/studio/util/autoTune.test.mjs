import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_TUNE_DEFAULT_CONFIG,
  AUTO_TUNE_DEFECT_SCORE_CAP,
  AUTO_TUNE_PREFS_STORAGE_KEY,
  buildCritiqueRequirementsText,
  compressImageUrlForCritique,
  decideNextAutoRunStep,
  isAutoTunePlateau,
  loadAutoTunePrefs,
  normalizeAutoTuneConfig,
  parseCritiqueResponse,
  pickBestCritiqueRound,
  pickLatestCanvasContinuationNode,
  saveAutoTunePrefs,
  summarizeCritiqueHistory
} from './autoTune.js';
import { buildOfflineDemoProject } from './demoProject.js';
import { assetPath } from './assets.js';

test('normalizeAutoTuneConfig applies defaults and clamps bounds', () => {
  assert.deepEqual(normalizeAutoTuneConfig(), AUTO_TUNE_DEFAULT_CONFIG);
  assert.deepEqual(normalizeAutoTuneConfig(null), AUTO_TUNE_DEFAULT_CONFIG);

  const clamped = normalizeAutoTuneConfig({
    mode: 'invalid-mode',
    maxRounds: 99,
    targetScore: 10,
    focusTags: ['clarity', 'clarity', '', 'lighting'],
    autoApplyQuality: false
  });
  assert.equal(clamped.mode, 'off');
  assert.equal(clamped.maxRounds, 8);
  assert.equal(clamped.targetScore, 50);
  assert.deepEqual(clamped.focusTags, ['clarity', 'lighting']);
  assert.equal(clamped.autoApplyQuality, false);

  const lowBounds = normalizeAutoTuneConfig({
    mode: 'auto-tune',
    maxRounds: 0,
    targetScore: 150
  });
  assert.equal(lowBounds.mode, 'auto-tune');
  assert.equal(lowBounds.maxRounds, 1);
  assert.equal(lowBounds.targetScore, 100);
});

test('buildCritiqueRequirementsText formats tags and custom criteria cleanly', () => {
  const empty = buildCritiqueRequirementsText();
  assert.equal(empty, '');

  const combined = buildCritiqueRequirementsText({
    requirements: '  sharp eyes, clean background  ',
    focusTags: ['clarity', 'hands'],
    tagLabels: { clarity: 'Sharpness', hands: 'Hands' }
  });
  assert.match(combined, /Focus: Sharpness, Hands/);
  assert.match(combined, /sharp eyes, clean background/);
});

test('parseCritiqueResponse parses fenced JSON, inline JSON, and structured objects safely', () => {
  const fenced = [
    '```json',
    '{',
    '  "score": 73,',
    '  "passed": false,',
    '  "summary": "Subject is clear but hands are distorted",',
    '  "issues": ["Extra finger on left hand", "  "],',
    '  "suggestions": ["Specify five natural fingers"],',
    '  "tunedPrompt": "cinematic portrait, five natural fingers",',
    '  "paramPatch": { "quality": "high", "count": 99 }',
    '}',
    '```'
  ].join('\n');

  const parsedFenced = parseCritiqueResponse(fenced, { targetScore: 85 });
  assert.equal(parsedFenced.score, 73);
  assert.equal(parsedFenced.passed, false);
  assert.equal(parsedFenced.summary, 'Subject is clear but hands are distorted');
  assert.deepEqual(parsedFenced.issues, ['Extra finger on left hand']);
  assert.deepEqual(parsedFenced.suggestions, ['Specify five natural fingers']);
  assert.equal(parsedFenced.tunedPrompt, 'cinematic portrait, five natural fingers');
  assert.deepEqual(parsedFenced.paramPatch, { quality: 'high' });
  assert.equal(parsedFenced.parseFailed, false);

  const inlineJson = parseCritiqueResponse('Review result: {"score": 92, "summary": "Great"}', { targetScore: 85 });
  assert.equal(inlineJson.score, 92);
  assert.equal(inlineJson.passed, true);

  const structured = parseCritiqueResponse({
    score: 120,
    passed: true,
    tunedPrompt: 'refined prompt',
    paramPatch: { quality: 'ultra-invalid' }
  });
  assert.equal(structured.score, 100);
  assert.equal(structured.passed, true);
  assert.equal(structured.paramPatch, null);
});

test('parseCritiqueResponse degrades gracefully on non-JSON plain text', () => {
  const degraded = parseCritiqueResponse('Model refused to return JSON, look at lighting');
  assert.equal(degraded.score, 0);
  assert.equal(degraded.passed, false);
  assert.equal(degraded.tunedPrompt, '');
  assert.equal(degraded.parseFailed, true);
  assert.match(degraded.summary, /look at lighting/);
});

test('decideNextAutoRunStep stops when mode is off', () => {
  const step = decideNextAutoRunStep({ mode: 'off', round: 1, maxRounds: 3, basePrompt: 'cat' });
  assert.equal(step.action, 'stop');
  assert.equal(step.reason, 'mode_off');
});

test('decideNextAutoRunStep handles continuous mode up to maxRounds', () => {
  const next = decideNextAutoRunStep({ mode: 'continuous', round: 1, maxRounds: 3, basePrompt: 'neon city' });
  assert.equal(next.action, 'continue');
  assert.equal(next.nextRound, 2);
  assert.equal(next.nextPrompt, 'neon city');

  const stop = decideNextAutoRunStep({ mode: 'continuous', round: 3, maxRounds: 3, basePrompt: 'neon city' });
  assert.equal(stop.action, 'stop');
  assert.equal(stop.reason, 'max_rounds');
});

test('decideNextAutoRunStep converges on target score or passed flag in auto-tune mode', () => {
  const byScore = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 1,
    maxRounds: 3,
    targetScore: 85,
    critique: { score: 85, passed: false, tunedPrompt: 'x' },
    basePrompt: 'portrait'
  });
  assert.equal(byScore.action, 'stop');
  assert.equal(byScore.reason, 'target_reached');

  const byPassed = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 2,
    maxRounds: 3,
    targetScore: 90,
    critique: { score: 82, passed: true, tunedPrompt: 'x' },
    basePrompt: 'portrait'
  });
  assert.equal(byPassed.action, 'stop');
  assert.equal(byPassed.reason, 'target_reached');
});

test('decideNextAutoRunStep stops at maxRounds even if auto-tune score is below target', () => {
  const step = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 3,
    maxRounds: 3,
    targetScore: 85,
    critique: { score: 70, passed: false, tunedPrompt: 'better prompt' },
    basePrompt: 'portrait'
  });
  assert.equal(step.action, 'stop');
  assert.equal(step.reason, 'max_rounds');
});

test('decideNextAutoRunStep applies tunedPrompt and allowed paramPatch when continuing', () => {
  const withPatch = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 1,
    maxRounds: 3,
    targetScore: 85,
    critique: {
      score: 73,
      passed: false,
      tunedPrompt: 'sharp studio portrait, 85mm lens',
      paramPatch: { quality: 'high' }
    },
    basePrompt: 'portrait',
    autoApplyQuality: true,
    allowedQualities: ['medium', 'high']
  });
  assert.equal(withPatch.action, 'continue');
  assert.equal(withPatch.nextRound, 2);
  assert.equal(withPatch.nextPrompt, 'sharp studio portrait, 85mm lens');
  assert.deepEqual(withPatch.paramPatch, { quality: 'high' });

  const disallowedPatch = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 1,
    maxRounds: 3,
    targetScore: 85,
    critique: {
      score: 73,
      passed: false,
      tunedPrompt: '',
      paramPatch: { quality: 'high' }
    },
    basePrompt: 'fallback prompt',
    autoApplyQuality: false
  });
  assert.equal(disallowedPatch.action, 'continue');
  assert.equal(disallowedPatch.nextPrompt, 'fallback prompt');
  assert.equal(disallowedPatch.paramPatch, null);
});

test('compressImageUrlForCritique degrades safely outside DOM canvas environments', async () => {
  assert.equal(await compressImageUrlForCritique(''), '');
  const passthrough = await compressImageUrlForCritique('https://example.com/a.png');
  assert.equal(passthrough, 'https://example.com/a.png');
});

test('compressImageUrlForCritique compresses blob URLs via Image+Canvas without calling fetch (CSP safe)', async () => {
  const prevDocument = globalThis.document;
  const prevImage = globalThis.Image;
  const prevFetch = globalThis.fetch;
  let fetchCalled = false;
  let crossOriginSet = false;
  let drawnDims = null;

  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('fetch must not be called for blob: URLs');
  };
  globalThis.Image = class MockImage {
    set crossOrigin(val) {
      if (val) crossOriginSet = true;
    }
    set src(val) {
      this._src = val;
      this.naturalWidth = 2048;
      this.naturalHeight = 1024;
      queueMicrotask(() => this.onload?.());
    }
  };
  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') return {};
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            drawImage(_img, _x, _y, w, h) {
              drawnDims = { w, h };
            }
          };
        },
        toDataURL() {
          return 'data:image/jpeg;base64,MOCKJPEG';
        }
      };
    }
  };

  try {
    const out = await compressImageUrlForCritique('blob:http://127.0.0.1:4173/abc-123');
    assert.equal(out, 'data:image/jpeg;base64,MOCKJPEG');
    assert.equal(fetchCalled, false);
    assert.equal(crossOriginSet, false);
    assert.deepEqual(drawnDims, { w: 1024, h: 512 });
  } finally {
    globalThis.document = prevDocument;
    globalThis.Image = prevImage;
    globalThis.fetch = prevFetch;
  }
});

test('loadAutoTunePrefs and saveAutoTunePrefs persist preferences while keeping mode off', () => {
  const prevStorage = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val))
  };
  try {
    saveAutoTunePrefs({
      mode: 'auto-tune',
      maxRounds: 6,
      targetScore: 92,
      focusTags: ['clarity', 'lighting'],
      autoApplyQuality: false
    });
    const rawSaved = JSON.parse(store.get(AUTO_TUNE_PREFS_STORAGE_KEY));
    assert.equal(rawSaved.maxRounds, 6);
    assert.equal(rawSaved.targetScore, 92);
    assert.equal('mode' in rawSaved, false);

    const loaded = loadAutoTunePrefs();
    assert.equal(loaded.maxRounds, 6);
    assert.equal(loaded.targetScore, 92);
    assert.deepEqual(loaded.focusTags, ['clarity', 'lighting']);
    assert.equal(loaded.autoApplyQuality, false);

    store.set(AUTO_TUNE_PREFS_STORAGE_KEY, '{broken-json');
    assert.deepEqual(loadAutoTunePrefs(), {
      maxRounds: 3,
      targetScore: 85,
      focusTags: [],
      autoApplyQuality: true,
      allowImageEdit: true,
      stopOnPlateau: true,
      initialCandidates: 1,
      backgroundExecution: true
    });
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test('pickLatestCanvasContinuationNode returns most recent non-video node', () => {
  assert.equal(pickLatestCanvasContinuationNode([]), null);
  assert.equal(pickLatestCanvasContinuationNode([{ id: 'v1', kind: 'video', url: 'a.mp4' }]), null);

  const picked = pickLatestCanvasContinuationNode([
    { id: 'img-1', kind: 'image', url: '1.png', prompt: 'first' },
    { id: 'vid-1', kind: 'video', url: '1.mp4', prompt: 'video' },
    { id: 'img-2', kind: 'image', url: '2.png', prompt: 'second' },
    { id: 'vid-2', kind: 'video', url: '2.mp4', prompt: 'video2' }
  ]);
  assert.equal(picked?.id, 'img-2');
});

test('compressImageUrlForCritique prefers protected persistedUrl over stale unmounted blob: and never returns blob:', async () => {
  const prevDocument = globalThis.document;
  const prevImage = globalThis.Image;
  const prevUrl = globalThis.URL;
  const loadedSrcs = [];
  const revokedUrls = [];

  globalThis.URL = {
    ...prevUrl,
    revokeObjectURL: (u) => revokedUrls.push(u)
  };
  globalThis.Image = class MockImage {
    set src(val) {
      loadedSrcs.push(val);
      this.naturalWidth = 512;
      this.naturalHeight = 512;
      queueMicrotask(() => this.onload?.());
    }
  };
  globalThis.document = {
    querySelectorAll: () => [],
    createElement: (tag) => (tag !== 'canvas' ? {} : {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: () => {} }),
      toDataURL: () => 'data:image/jpeg;base64,RECOVERED'
    })
  };

  try {
    const recovered = await compressImageUrlForCritique('blob:http://127.0.0.1/stale-blob', {
      fallbackUrls: ['/studio-api/history/r1/assets/0.png'],
      resolveProtectedUrl: async () => 'blob:http://127.0.0.1/fresh-protected-blob'
    });
    assert.equal(recovered, 'data:image/jpeg;base64,RECOVERED');
    assert.deepEqual(loadedSrcs, ['blob:http://127.0.0.1/fresh-protected-blob']);
    assert.deepEqual(revokedUrls, ['blob:http://127.0.0.1/fresh-protected-blob']);

    globalThis.Image = class BrokenImage {
      set src(_val) {
        queueMicrotask(() => this.onerror?.());
      }
    };
    const emptyOnStaleBlobOnly = await compressImageUrlForCritique('blob:http://127.0.0.1/dead-only');
    assert.equal(emptyOnStaleBlobOnly, '');
  } finally {
    globalThis.document = prevDocument;
    globalThis.Image = prevImage;
    globalThis.URL = prevUrl;
  }
});

test('Auto-Tune v2 Hard Defect Gate caps score and blocks passing when criticalDefects are present', () => {
  const inflated = parseCritiqueResponse({
    score: 94,
    passed: true,
    criticalDefects: ['Garbled headline text on poster', 'Six fingers on right hand'],
    strategy: 'image-edit',
    editInstruction: 'Fix the right hand to have five natural fingers and rewrite headline as CRAFT STUDIO',
    visionUsed: true,
    tunedPrompt: 'clean poster with crisp CRAFT STUDIO typography'
  }, { targetScore: 85 });

  assert.equal(inflated.passed, false);
  assert.equal(inflated.defectBlocked, true);
  assert.equal(inflated.score, AUTO_TUNE_DEFECT_SCORE_CAP);
  assert.equal(inflated.strategy, 'image-edit');
  assert.equal(inflated.criticalDefects.length, 2);

  const step = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 1,
    maxRounds: 4,
    targetScore: 85,
    critique: { ...inflated, imageUrl: '/studio-api/history/r1/assets/0.png' },
    basePrompt: 'poster',
    allowImageEdit: true
  });
  assert.equal(step.action, 'continue');
  assert.equal(step.strategy, 'image-edit');
  assert.equal(step.sourceImageUrl, '/studio-api/history/r1/assets/0.png');
  assert.match(step.nextPrompt, /five natural fingers/);
});

test('Auto-Tune v2 pickBestCritiqueRound prefers zero critical defects over higher raw score and tracks anti-regression', () => {
  const r1 = { round: 1, score: 82, criticalDefects: [], imageUrl: '/r1.png' };
  const r2 = { round: 2, score: 70, criticalDefects: ['Extra limb'], imageUrl: '/r2.png' };
  const r3 = { round: 3, score: 79, criticalDefects: [], imageUrl: '/r3.png' };

  const best = pickBestCritiqueRound([r1, r2, r3]);
  assert.equal(best?.round, 1);
  assert.equal(best?.imageUrl, '/r1.png');

  const stepFromDegraded = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 3,
    maxRounds: 5,
    targetScore: 90,
    critique: {
      round: 3,
      score: 79,
      passed: false,
      criticalDefects: [],
      strategy: 'image-edit',
      editInstruction: 'Sharpen specular reflections',
      imageUrl: '/r3.png'
    },
    history: [r1, r2, r3],
    basePrompt: 'luxury watch',
    allowImageEdit: true,
    stopOnPlateau: false
  });
  assert.equal(stepFromDegraded.action, 'continue');
  assert.equal(stepFromDegraded.strategy, 'image-edit');
  assert.equal(stepFromDegraded.sourceImageUrl, '/r1.png');
  assert.equal(stepFromDegraded.sourceRound, 1);
});

test('Auto-Tune v2 plateau detector stops early after consecutive non-improving rounds', () => {
  const flatHistory = [
    { round: 1, score: 78, criticalDefects: [] },
    { round: 2, score: 79, criticalDefects: [] },
    { round: 3, score: 78, criticalDefects: [] }
  ];
  assert.equal(isAutoTunePlateau(flatHistory), true);

  const improvingByDefectFix = [
    { round: 1, score: 70, criticalDefects: ['Bad hand', 'Typo'] },
    { round: 2, score: 70, criticalDefects: ['Typo'] },
    { round: 3, score: 70, criticalDefects: [] }
  ];
  assert.equal(isAutoTunePlateau(improvingByDefectFix), false);

  const step = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 3,
    maxRounds: 6,
    targetScore: 90,
    critique: { round: 3, score: 78, passed: false, criticalDefects: [], tunedPrompt: 'retry' },
    history: flatHistory,
    basePrompt: 'watch',
    stopOnPlateau: true
  });
  assert.equal(step.action, 'stop');
  assert.equal(step.reason, 'plateau');
  assert.equal(step.bestRound?.round, 2);
});

test('Auto-Tune v2 summarizeCritiqueHistory and visionUsed fallback preserve critical metadata', () => {
  const parsed = parseCritiqueResponse({ score: 80, passed: false, visionUsed: false, bestCandidateIndex: 2, summary: 'Text only' });
  assert.equal(parsed.visionUsed, false);
  assert.equal(parsed.bestCandidateIndex, 2);

  const summary = summarizeCritiqueHistory([
    { round: 1, score: 65, passed: false, strategy: 'image-edit', criticalDefects: ['Typo'], issues: ['Dim'], summary: 'Fix text' }
  ]);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].strategy, 'image-edit');
  assert.deepEqual(summary[0].criticalDefects, ['Typo']);
});

test('buildOfflineDemoProject builds cohesive 3-round Auto-Tune v2 & lineage demo without API calls', () => {
  const demo = buildOfflineDemoProject();
  assert.equal(demo.results.length, 3);
  assert.equal(demo.canvasNodes.length, 3);
  assert.equal(demo.canvasNodes[1].parentId, demo.canvasNodes[0].id);
  assert.equal(demo.canvasNodes[2].parentId, demo.canvasNodes[1].id);
  assert.equal(demo.critiqueHistory.length, 3);
  assert.equal(demo.critiqueHistory[0].defectBlocked, true);
  assert.equal(demo.critiqueHistory[0].strategy, 'image-edit');
  assert.equal(demo.critiqueHistory[0].criticalDefects.length, 2);
  assert.equal(demo.critiqueHistory[2].passed, true);
  assert.equal(demo.critiqueHistory[2].score, 93);
  assert.match(demo.prompt, /brutalist concrete gallery atrium/i);
});

test('assetPath is idempotent on subpath deployments (/studio/)', () => {
  const once = assetPath('image-library/cases/case-8.webp', '/studio/');
  assert.equal(once, '/studio/image-library/cases/case-8.webp');
  const twice = assetPath(once, '/studio/');
  assert.equal(twice, '/studio/image-library/cases/case-8.webp');
  const thrice = assetPath(twice, '/studio/');
  assert.equal(thrice, '/studio/image-library/cases/case-8.webp');
  assert.equal(assetPath('/studio-api/history/r1/assets/0.png', '/studio/'), '/studio-api/history/r1/assets/0.png');
});
