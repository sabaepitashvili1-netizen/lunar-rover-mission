import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeStraightLineBaseline,
  findSafeRouteAStar,
  type PlanningMode,
  type Point,
} from './src/lib/astar.ts';
import {
  getAgentHealthStatus,
  runAutonomousAgent,
} from './src/lib/agentService.ts';
import { validateTerrainJson, type TerrainData } from './src/lib/terrain.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PUBLIC_DATA_DIR = path.resolve(__dirname, 'public', 'data');
const PUBLIC_ASSETS_DIR = path.resolve(__dirname, 'public', 'assets');
const TERRAIN_FILE_PATH = path.resolve(PUBLIC_DATA_DIR, 'terrain.json');
const DIST_DIR = path.resolve(__dirname, 'dist');
const PORT = Number(process.env.PORT) || 3000;

function isValidPoint(val: unknown, size: number): val is Point {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    typeof obj.x === 'number' &&
    typeof obj.y === 'number' &&
    Number.isInteger(obj.x) &&
    Number.isInteger(obj.y) &&
    obj.x >= 0 &&
    obj.x < size &&
    obj.y >= 0 &&
    obj.y < size
  );
}

async function loadDiskTerrain(): Promise<
  { ok: true; data: TerrainData } | { ok: false; status: number; error: string }
> {
  if (!TERRAIN_FILE_PATH.startsWith(PUBLIC_DATA_DIR + path.sep)) {
    return {
      ok: false,
      status: 400,
      error: 'რელიეფის ფაილის მისამართი არავალიდურია.',
    };
  }

  let rawText: string;
  try {
    rawText = await fs.readFile(TERRAIN_FILE_PATH, 'utf-8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return {
        ok: false,
        status: 404,
        error: 'ფაილი public/data/terrain.json ვერ მოიძებნა. გთხოვთ ატვირთოთ რეალური რელიეფის მონაცემები.',
      };
    }
    return {
      ok: false,
      status: 500,
      error: 'public/data/terrain.json ფაილის წაკითხვა ვერ მოხერხდა.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      status: 422,
      error: 'public/data/terrain.json არ არის ვალიდური JSON ფორმატის.',
    };
  }

  const validated = validateTerrainJson(parsed);
  if (!validated.ok) {
    return { ok: false, status: 422, error: validated.error };
  }

  return { ok: true, data: validated.data };
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '6mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/agent/health', (_req, res) => {
    res.json(getAgentHealthStatus());
  });

  app.get('/api/terrain', async (_req, res) => {
    const diskResult = await loadDiskTerrain();
    if (!diskResult.ok) {
      res.json({
        ok: false,
        missing: diskResult.status === 404,
        error: diskResult.error,
      });
      return;
    }
    res.json({ ok: true, data: diskResult.data });
  });

  app.post('/api/route', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      res.status(400).json({
        ok: false,
        error: 'მოთხოვნის ტანი უნდა იყოს JSON ობიექტი start და goal ველებით.',
      });
      return;
    }

    const payload = body as Record<string, unknown>;
    const maxSlopeRaw = payload.maxSlopeDeg === undefined ? 20 : payload.maxSlopeDeg;
    if (
      typeof maxSlopeRaw !== 'number' ||
      !Number.isFinite(maxSlopeRaw) ||
      maxSlopeRaw <= 0 ||
      maxSlopeRaw > 89
    ) {
      res.status(400).json({
        ok: false,
        error: 'ველი maxSlopeDeg უნდა იყოს რიცხვი 0-ზე მეტი და 89-მდე (მაგ. 20).',
      });
      return;
    }

    let terrain: TerrainData;

    const hasInlineGrid =
      payload.heights !== undefined ||
      payload.size !== undefined ||
      payload.cellMeters !== undefined;

    if (hasInlineGrid) {
      const validated = validateTerrainJson({
        size: payload.size,
        cellMeters: payload.cellMeters,
        source: typeof payload.source === 'string' && payload.source ? payload.source : 'api-payload',
        product:
          typeof payload.product === 'string' && payload.product ? payload.product : 'custom-grid',
        heights: payload.heights,
      });
      if (!validated.ok) {
        res.status(400).json({ ok: false, error: validated.error });
        return;
      }
      terrain = validated.data;
    } else {
      const diskResult = await loadDiskTerrain();
      if (!diskResult.ok) {
        res.status(diskResult.status).json({ ok: false, error: diskResult.error });
        return;
      }
      terrain = diskResult.data;
    }

    if (!isValidPoint(payload.start, terrain.size)) {
      res.status(400).json({
        ok: false,
        error: `ველი start უნდა იყოს {x, y} მთელი კოორდინატები დიაპაზონში [0, ${terrain.size - 1}].`,
      });
      return;
    }

    if (!isValidPoint(payload.goal, terrain.size)) {
      res.status(400).json({
        ok: false,
        error: `ველი goal უნდა იყოს {x, y} მთელი კოორდინატები დიაპაზონში [0, ${terrain.size - 1}].`,
      });
      return;
    }

    const start: Point = { x: payload.start.x, y: payload.start.y };
    const goal: Point = { x: payload.goal.x, y: payload.goal.y };
    const includeExplored = payload.includeExplored === true;
    const avoidCraters = payload.avoidCraters !== false;
    const rockMarginM =
      typeof payload.rockMarginM === 'number' && Number.isFinite(payload.rockMarginM)
        ? Math.max(0.5, Math.min(6, payload.rockMarginM))
        : 1.5;
    const mode: PlanningMode =
      payload.mode === 'safest' || payload.mode === 'fastest' || payload.mode === 'balanced'
        ? payload.mode
        : 'balanced';
    const blockedCells = Array.isArray(payload.blockedCells)
      ? payload.blockedCells.filter((pt): pt is Point => isValidPoint(pt, terrain.size))
      : undefined;

    const grid = {
      size: terrain.size,
      cellMeters: terrain.cellMeters,
      heights: terrain.heights,
    };

    const routeResult = findSafeRouteAStar(grid, {
      start,
      goal,
      maxSlopeDeg: maxSlopeRaw,
      avoidCraters,
      rockMarginM,
      mode,
      blockedCells,
    });

    const baseline = computeStraightLineBaseline(grid, start, goal, maxSlopeRaw);

    res.json({
      ok: true,
      maxSlopeDeg: maxSlopeRaw,
      start,
      goal,
      terrainMeta: {
        size: terrain.size,
        cellMeters: terrain.cellMeters,
        source: terrain.source,
        product: terrain.product,
      },
      found: routeResult.found,
      reason: routeResult.reason ?? null,
      path: routeResult.path,
      exploredCount: routeResult.exploredCount,
      explored: includeExplored ? routeResult.explored : undefined,
      distanceMeters: routeResult.distanceMeters,
      distanceKm: routeResult.distanceKm,
      steepestSlopeDeg: routeResult.steepestSlopeDeg,
      uphillMeters: routeResult.uphillMeters ?? 0,
      riskScore: routeResult.riskScore ?? 0,
      craterRimsAvoided: routeResult.craterRimsAvoided ?? 0,
      totalCost: routeResult.totalCost,
      stepSlopesDeg: routeResult.stepSlopesDeg,
      straightLineBaseline: {
        segmentCount: baseline.segmentCount,
        unsafeSegments: baseline.unsafeSegments,
        distanceMeters: baseline.distanceMeters,
        distanceKm: baseline.distanceKm,
        steepestSlopeDeg: baseline.steepestSlopeDeg,
      },
    });
  });

  app.post('/api/agent', async (req, res) => {
    const clientIp =
      (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
      req.ip ||
      'unknown';

    let fallbackTerrain: TerrainData | null = null;
    const bodyObj = req.body as Record<string, unknown> | undefined;
    const rs = bodyObj?.roverState as Record<string, unknown> | undefined;
    if (!rs?.terrain) {
      const disk = await loadDiskTerrain();
      if (disk.ok) fallbackTerrain = disk.data;
    }

    const result = await runAutonomousAgent(req.body, {
      ip: clientIp,
      fallbackTerrain,
    });

    res.status(result.status).json({
      ok: result.ok,
      errorCode: result.errorCode,
      error: result.error,
      model: result.model,
      reply: result.reply,
      trace: result.trace,
      actions: result.actions,
      plan: result.plan,
      report: result.report,
    });
  });

  // Always serve public/data and public/assets directly so uploaded data and assets are picked up immediately
  app.use('/data', express.static(PUBLIC_DATA_DIR, { fallthrough: true }));
  app.use('/assets', express.static(PUBLIC_ASSETS_DIR, { fallthrough: true }));

  return app;
}

async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Lunar Rover Mission server listening on http://0.0.0.0:${PORT}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
