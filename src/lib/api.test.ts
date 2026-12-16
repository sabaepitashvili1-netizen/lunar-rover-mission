import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../../server.ts';

async function withServer(
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('GET /api/terrain returns ok:false missing:true cleanly (HTTP 200) when terrain.json is optional/absent', async () => {
  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/terrain`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      ok: boolean;
      missing?: boolean;
      error?: string;
    };
    assert.equal(data.ok, false);
    assert.equal(data.missing, true);
    assert.ok(typeof data.error === 'string' && data.error.length > 0);
  });
});

test('POST /api/route returns clear 404 when public/data/terrain.json is missing', async () => {
  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        start: { x: 0, y: 0 },
        goal: { x: 2, y: 2 },
        maxSlopeDeg: 20,
      }),
    });
    assert.equal(res.status, 404);
    const data = (await res.json()) as { ok: boolean; error: string };
    assert.equal(data.ok, false);
    assert.match(data.error, /terrain\.json/);
  });
});

test('POST /api/route handles start === goal, unreachable goal, and validation errors', async () => {
  await withServer(async (baseUrl) => {
    // 1. start === goal
    const sameRes = await fetch(`${baseUrl}/api/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        size: 3,
        cellMeters: 80,
        heights: [0, 0, 0, 0, 0, 0, 0, 0, 0],
        start: { x: 1, y: 1 },
        goal: { x: 1, y: 1 },
        maxSlopeDeg: 20,
      }),
    });
    assert.equal(sameRes.status, 200);
    const sameData = (await sameRes.json()) as {
      ok: boolean;
      found: boolean;
      distanceKm: number;
      path: Array<{ x: number; y: number }>;
    };
    assert.equal(sameData.ok, true);
    assert.equal(sameData.found, true);
    assert.equal(sameData.distanceKm, 0);
    assert.deepEqual(sameData.path, [{ x: 1, y: 1 }]);

    // 2. unreachable goal (4x4 grid where start (1,1) is walled off by 100m cliffs)
    const blockedRes = await fetch(`${baseUrl}/api/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        size: 4,
        cellMeters: 80,
        heights: [
          100, 100, 100, 100,
          100,   0, 100, 100,
          100, 100, 100, 100,
          100, 100, 100,   0,
        ],
        start: { x: 1, y: 1 },
        goal: { x: 3, y: 3 },
        maxSlopeDeg: 20,
      }),
    });
    assert.equal(blockedRes.status, 200);
    const blockedData = (await blockedRes.json()) as {
      ok: boolean;
      found: boolean;
      reason: string;
    };
    assert.equal(blockedData.ok, true);
    assert.equal(blockedData.found, false);
    assert.ok(blockedData.reason.length > 0);

    // 3. invalid coordinates out of bounds
    const invalidRes = await fetch(`${baseUrl}/api/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        size: 3,
        cellMeters: 80,
        heights: [0, 0, 0, 0, 0, 0, 0, 0, 0],
        start: { x: 0, y: 0 },
        goal: { x: 5, y: 5 },
        maxSlopeDeg: 20,
      }),
    });
    assert.equal(invalidRes.status, 400);
    const invalidData = (await invalidRes.json()) as { ok: boolean; error: string };
    assert.equal(invalidData.ok, false);
    assert.ok(invalidData.error.length > 0);
  });
});

test('GET /data/moon_meta.json, moon_color.jpg, and moon_height.png serve valid NASA lunar assets', async () => {
  await withServer(async (baseUrl) => {
    const metaRes = await fetch(`${baseUrl}/data/moon_meta.json`);
    assert.equal(metaRes.status, 200);
    const metaJson = (await metaRes.json()) as {
      product: string;
      radiusKm: number;
      minMeters: number;
      maxMeters: number;
    };
    assert.match(metaJson.product, /LRO LOLA/);
    assert.equal(metaJson.radiusKm, 1737.4);
    assert.ok(metaJson.maxMeters > metaJson.minMeters);

    const colorRes = await fetch(`${baseUrl}/data/moon_color.jpg`);
    assert.equal(colorRes.status, 200);
    const colorType = colorRes.headers.get('content-type') || '';
    assert.ok(colorType.startsWith('image/jpeg'));
    const colorBuf = new Uint8Array(await colorRes.arrayBuffer());
    assert.deepEqual(Array.from(colorBuf.slice(0, 2)), [0xff, 0xd8]); // JPEG SOI

    const heightRes = await fetch(`${baseUrl}/data/moon_height.png`);
    assert.equal(heightRes.status, 200);
    const heightType = heightRes.headers.get('content-type') || '';
    assert.ok(heightType.startsWith('image/png'));
    const heightBuf = new Uint8Array(await heightRes.arrayBuffer());
    const dv = new DataView(heightBuf.buffer, heightBuf.byteOffset, heightBuf.byteLength);
    assert.equal(dv.getUint32(16), 4096);
    assert.equal(dv.getUint32(20), 2048);

    const heightsRes = await fetch(`${baseUrl}/data/moon_heights.png`);
    assert.equal(heightsRes.status, 200);
    const heightsType = heightsRes.headers.get('content-type') || '';
    assert.ok(heightsType.startsWith('image/png'));
    const heightsBuf = new Uint8Array(await heightsRes.arrayBuffer());
    const dv16 = new DataView(heightsBuf.buffer, heightsBuf.byteOffset, heightsBuf.byteLength);
    assert.equal(dv16.getUint32(16), 2880);
    assert.equal(dv16.getUint32(20), 1440);
    assert.equal(heightsBuf[24], 8);
    assert.equal(heightsBuf[25], 2); // 8-bit RGB PNG

    const starMetaRes = await fetch(`${baseUrl}/data/starmap_meta.json`);
    assert.equal(starMetaRes.status, 200);
    const starMeta = (await starMetaRes.json()) as {
      source: string;
      product: string;
      frame: string;
    };
    assert.match(starMeta.product, /Deep Star Maps 2020/);
    assert.match(starMeta.frame, /equatorial J2000/);
    assert.match(starMeta.frame, /RA 0h/);

    const starRes = await fetch(`${baseUrl}/data/starmap.jpg`);
    assert.equal(starRes.status, 200);
    assert.ok((starRes.headers.get('content-type') || '').startsWith('image/jpeg'));
    const starBuf = new Uint8Array(await starRes.arrayBuffer());
    assert.deepEqual(Array.from(starBuf.slice(0, 2)), [0xff, 0xd8]); // JPEG SOI
  });
});

test('GET /assets/rover.png serves transparent RGBA rover PNG', async () => {
  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/assets/rover.png`);
    assert.equal(res.status, 200);
    const ctype = res.headers.get('content-type') || '';
    assert.ok(ctype.startsWith('image/png'));
    const buf = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual(Array.from(buf.slice(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const width = dv.getUint32(16);
    const height = dv.getUint32(20);
    const colorType = buf[25];
    assert.equal(width, 500);
    assert.equal(height, 500);
    assert.equal(colorType, 6); // RGBA transparent PNG
  });
});

test('GET /data/site_meta.json, site_heights.png, and site_slope.png serve valid 5m Site01 LOLA assets', async () => {
  await withServer(async (baseUrl) => {
    const metaRes = await fetch(`${baseUrl}/data/site_meta.json`);
    assert.equal(metaRes.status, 200);
    const siteMeta = (await metaRes.json()) as {
      site: string;
      cellMeters: number;
      size: number;
      interpolatedNote: string;
    };
    assert.equal(siteMeta.site, 'Site01');
    assert.equal(siteMeta.cellMeters, 5.0);
    assert.equal(siteMeta.size, 2048);

    const hRes = await fetch(`${baseUrl}/data/site_heights.png`);
    assert.equal(hRes.status, 200);
    assert.ok((hRes.headers.get('content-type') || '').startsWith('image/png'));
    const hBuf = new Uint8Array(await hRes.arrayBuffer());
    const hDv = new DataView(hBuf.buffer, hBuf.byteOffset, hBuf.byteLength);
    assert.equal(hDv.getUint32(16), 2048);
    assert.equal(hDv.getUint32(20), 2048);
    assert.equal(hBuf[24], 8);
    assert.equal(hBuf[25], 2); // 8-bit RGB

    const sRes = await fetch(`${baseUrl}/data/site_slope.png`);
    assert.equal(sRes.status, 200);
    assert.ok((sRes.headers.get('content-type') || '').startsWith('image/png'));
    const sBuf = new Uint8Array(await sRes.arrayBuffer());
    const sDv = new DataView(sBuf.buffer, sBuf.byteOffset, sBuf.byteLength);
    assert.equal(sDv.getUint32(16), 2048);
    assert.equal(sDv.getUint32(20), 2048);
    assert.equal(sBuf[24], 8);
    assert.equal(sBuf[25], 0); // 8-bit Grayscale
  });
});

test('POST /api/agent validates payload and returns clean 503 when GEMINI_API_KEY is unset', async () => {
  await withServer(async (baseUrl) => {
    const badRes = await fetch(`${baseUrl}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '' }),
    });
    assert.equal(badRes.status, 400);
    const badJson = (await badRes.json()) as { ok: boolean; errorCode?: string };
    assert.equal(badJson.ok, false);

    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const noKeyRes = await fetch(`${baseUrl}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'წადი ბორცვთან',
          roverState: {
            terrain: {
              size: 5,
              cellMeters: 10,
              source: 'test',
              product: 'test',
              heights: new Array(25).fill(0),
            },
          },
        }),
      });
      assert.equal(noKeyRes.status, 503);
      const noKeyJson = (await noKeyRes.json()) as {
        ok: boolean;
        errorCode?: string;
        error?: string;
      };
      assert.equal(noKeyJson.ok, false);
      assert.equal(noKeyJson.errorCode, 'GEMINI_NOT_CONFIGURED');
      assert.ok(noKeyJson.error && noKeyJson.error.length > 0);

      // /api/agent/health
      const healthOff = await fetch(`${baseUrl}/api/agent/health`);
      assert.equal(healthOff.status, 200);
      const hOffJson = (await healthOff.json()) as {
        ok: boolean;
        configured: boolean;
        ready: boolean;
        model: string;
      };
      assert.equal(hOffJson.ok, true);
      assert.equal(hOffJson.configured, false);
      assert.equal(hOffJson.ready, false);

      // /api/agent phase=report still produces honest telemetry report without GEMINI_API_KEY
      const repRes = await fetch(`${baseUrl}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phase: 'report',
          message: 'ანგარიში',
          roverState: {
            siteLabel: 'Site01',
            terrain: {
              size: 5,
              cellMeters: 10,
              source: 'test',
              product: 'test',
              heights: new Array(25).fill(0),
            },
          },
          runLog: {
            taskText: 'ტესტური მისია',
            siteLabel: 'Site01',
            outcome: 'stopped',
            planDistanceKm: 0.2,
            actualDistanceKm: 0.1,
            planMaxSlopeDeg: 5,
            actualMaxSlopeDeg: 4,
            maxSlopeLimitDeg: 20,
            elapsedSec: 6.2,
            collisions: 0,
            replans: 0,
            rocksAvoided: 1,
            craterRimsAvoided: 0,
            planPath: [{ x: 0, y: 0 }, { x: 4, y: 4 }],
            actualPath: [{ x: 0, y: 0 }, { x: 2, y: 2 }],
            gridSize: 5,
            cellMeters: 10,
            heights: new Array(25).fill(0),
            goalCell: { x: 4, y: 4 },
            events: [],
          },
        }),
      });
      assert.equal(repRes.status, 200);
      const repJson = (await repRes.json()) as {
        ok: boolean;
        report?: { verdictKind: string };
      };
      assert.equal(repJson.ok, true);
      assert.equal(repJson.report?.verdictKind, 'stopped_by_user');
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });
});

