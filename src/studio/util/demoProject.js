import { assetPath } from './assets.js';

function fallbackTranslate(_key, fallback) {
  return fallback;
}

/**
 * Builds an offline, zero-API interactive showcase project so visitors without
 * an API key can immediately experience Single Studio, Filmstrip Compare,
 * Auto-Tune v2 Critique Cards (Hard Defect Gate -> Image Edit -> Converged),
 * and the Infinite Canvas parent-child lineage graph.
 */
export function buildOfflineDemoProject({ t = fallbackTranslate } = {}) {
  const nowISO = new Date().toISOString();
  const r1Url = assetPath('image-library/videos/video-scene-establishing.webp');
  const r2Url = assetPath('image-library/videos/video-architecture-walkthrough.webp');
  const r3Url = assetPath('image-library/cases/case-8.webp');

  const r1Prompt = t(
    'single.demoR1Prompt',
    'Minimalist brutalist concrete gallery atrium, afternoon golden sunbeams slicing through geometric skylights over a still reflecting pool.'
  );
  const r2Edit = t(
    'single.demoR2Edit',
    'Keep concrete atrium perspective and skylight layout intact; correct misaligned water reflection lines on the right and tame clipped skylight highlights.'
  );
  const r3Prompt = t(
    'single.demoR3Prompt',
    'Architectural photography of a minimalist brutalist concrete gallery atrium, warm afternoon sunbeams casting crisp geometric bands across textured concrete walls, razor-accurate mirror reflection in a still indoor pool, 24mm tilt-shift lens, fine editorial grain.'
  );

  const history = [
    {
      round: 1,
      score: 68,
      passed: false,
      defectBlocked: true,
      criticalDefects: [
        t('single.demoR1Defect1', 'Small secondary label text slightly garbled'),
        t('single.demoR1Defect2', 'Specular highlight clipped on right glass shoulder')
      ],
      strategy: 'image-edit',
      strategyUsed: 'initial',
      sourceRound: 0,
      editInstruction: r2Edit,
      visionUsed: true,
      summary: t(
        'single.demoR1Summary',
        'Strong minimalist composition and warm color harmony, but hard visual defects blocked automatic approval. Switching to targeted image-edit.'
      ),
      issues: [
        t('single.demoR1Issue1', 'Secondary typography needs crisper edges'),
        t('single.demoR1Issue2', 'Highlight roll-off too steep')
      ],
      suggestions: [
        t('single.demoR1Suggest1', 'Preserve current travertine composition and refine via image-edit')
      ],
      tunedPrompt: r3Prompt,
      paramPatch: { quality: 'high' },
      imageUrl: r1Url,
      basePrompt: r1Prompt,
      originalPrompt: r1Prompt,
      model: 'demo-vlm-critic',
      timestamp: Date.now() - 40_000
    },
    {
      round: 2,
      score: 84,
      passed: false,
      defectBlocked: false,
      criticalDefects: [],
      strategy: 'image-edit',
      strategyUsed: 'image-edit',
      sourceRound: 1,
      editInstruction: t(
        'single.demoR2NextEdit',
        'Deepen contact shadow beneath the bottle base and lift subtle amber internal refraction.'
      ),
      visionUsed: true,
      summary: t(
        'single.demoR2Summary',
        'All critical defects resolved (+16 pts). One final lighting polish pass will cross the 85-point quality bar.'
      ),
      issues: [
        t('single.demoR2Issue1', 'Contact shadow slightly light on stone surface')
      ],
      suggestions: [
        t('single.demoR2Suggest1', 'Deepen base shadow and boost glass rim contrast')
      ],
      tunedPrompt: r3Prompt,
      paramPatch: null,
      imageUrl: r2Url,
      basePrompt: r2Edit,
      originalPrompt: r1Prompt,
      model: 'demo-vlm-critic',
      timestamp: Date.now() - 20_000
    },
    {
      round: 3,
      score: 93,
      passed: true,
      defectBlocked: false,
      criticalDefects: [],
      strategy: 'keep-best',
      strategyUsed: 'image-edit',
      sourceRound: 2,
      editInstruction: '',
      visionUsed: true,
      summary: t(
        'single.demoR3Summary',
        'Zero critical defects, crisp typography, rich optical refraction, and balanced editorial contrast. Converged at 93 pts.'
      ),
      issues: [],
      suggestions: [
        t('single.demoR3Suggest1', 'Ready for production export or Infinite Canvas layout variations')
      ],
      tunedPrompt: r3Prompt,
      paramPatch: null,
      imageUrl: r3Url,
      basePrompt: r3Prompt,
      originalPrompt: r1Prompt,
      model: 'demo-vlm-critic',
      timestamp: Date.now()
    }
  ];

  const canvasNodes = [
    {
      id: 'demo-node-r1',
      canvasIndex: 1,
      kind: 'image',
      url: r1Url,
      persistedUrl: r1Url,
      prompt: r1Prompt,
      rawPrompt: r1Prompt,
      aspect: '4:5',
      size: '1024x1280',
      model: 'demo-studio',
      x: 100,
      y: 120,
      width: 300,
      height: 375,
      createdAt: nowISO
    },
    {
      id: 'demo-node-r2',
      canvasIndex: 2,
      parentId: 'demo-node-r1',
      kind: 'image',
      url: r2Url,
      persistedUrl: r2Url,
      prompt: r2Edit,
      rawPrompt: r2Edit,
      aspect: '4:5',
      size: '1024x1280',
      model: 'demo-studio',
      x: 470,
      y: 120,
      width: 300,
      height: 375,
      createdAt: nowISO
    },
    {
      id: 'demo-node-r3',
      canvasIndex: 3,
      parentId: 'demo-node-r2',
      kind: 'image',
      url: r3Url,
      persistedUrl: r3Url,
      prompt: r3Prompt,
      rawPrompt: r3Prompt,
      aspect: '4:5',
      size: '1024x1280',
      model: 'demo-studio',
      x: 840,
      y: 120,
      width: 300,
      height: 375,
      createdAt: nowISO
    }
  ];

  return {
    prompt: r3Prompt,
    results: [r1Url, r2Url, r3Url],
    canvasNodes,
    selectedCanvasNodeId: 'demo-node-r3',
    critiqueHistory: history,
    statusMessage: t(
      'single.demoConvergedStatus',
      'Round 3 reached target (93 pts). Auto-tune demo complete!'
    )
  };
}
