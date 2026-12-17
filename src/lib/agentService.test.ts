import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getAgentHealthStatus,
  resetAgentRateLimits,
  runAutonomousAgent,
  type InteractionLikeClient,
} from './agentService.ts';
import type { TerrainData } from './terrain.ts';

function makeTestTerrain(): TerrainData {
  // 15x15 DEM at 20 m/cell with a hill at north-east (11,3), crater at (7,4), and cliff at (2,2)
  const size = 15;
  const heights = new Array<number>(size * size).fill(0);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Gentle hill centered near (11, 3) rising ~16m
      const dHill = Math.hypot(x - 11, y - 3);
      if (dHill < 3.5) {
        heights[y * size + x] += Math.round((3.5 - dHill) * 4.5);
      }
      // Concave crater centered near (7, 4)
      const dCrater = Math.hypot(x - 7, y - 4);
      if (dCrater < 1.8) {
        heights[y * size + x] -= Math.round((1.8 - dCrater) * 6);
      }
    }
  }
  // Steep impassable cliff at (2, 2): 150m spike surrounded by 0m
  heights[2 * size + 2] = 150;

  return {
    size,
    cellMeters: 20,
    source: 'LOLA test',
    product: 'test-patch',
    heights,
  };
}

function makeBaseBody(message: string, terrain = makeTestTerrain()) {
  return {
    message,
    roverState: {
      latDeg: -89.45,
      lonDeg: -137.3,
      elevationMeters: 0,
      slopeDeg: 1.5,
      cautionDeg: 15,
      forbiddenDeg: 22,
      rockAbundance: 1.0,
      avoidCraters: true,
      rockMarginM: 1.5,
      mode: 'balanced',
      landingLatDeg: -89.45,
      landingLonDeg: -137.3,
      siteLabel: 'Site01 ტესტი',
      startCell: { x: 7, y: 7 },
      roverCell: { x: 7, y: 7 },
      goalCell: null,
      drivingActive: false,
      collisions: 0,
      replans: 0,
      rocksAvoided: 0,
      craterRimsAvoided: 0,
      terrain,
    },
  };
}

test('returns 503 GEMINI_NOT_CONFIGURED cleanly when GEMINI_API_KEY is missing without faking reply', async () => {
  resetAgentRateLimits();
  const res = await runAutonomousAgent(makeBaseBody('წადი ბორცვთან'), {
    ip: '10.0.0.1',
    apiKey: '',
  });
  assert.equal(res.status, 503);
  assert.equal(res.ok, false);
  assert.equal(res.errorCode, 'GEMINI_NOT_CONFIGURED');
  assert.ok(res.error && res.error.includes('GEMINI_API_KEY'));
});

test('normal Georgian task executes set_constraints -> set_goal -> plan_route -> start_drive and drives safely', async () => {
  resetAgentRateLimits();
  let callIndex = 0;
  const mockClient: InteractionLikeClient = {
    async createInteraction(params) {
      callIndex++;
      if (callIndex === 1) {
        return {
          id: 'int_1',
          steps: [
            {
              type: 'function_call',
              id: 'c1',
              name: 'set_constraints',
              arguments: { maxSlope: 18, avoidCraters: true, mode: 'safest' },
            },
            {
              type: 'function_call',
              id: 'c2',
              name: 'set_goal',
              arguments: { feature: 'ბორცვი' },
            },
          ],
        };
      }
      if (callIndex === 2) {
        return {
          id: 'int_2',
          steps: [
            { type: 'function_call', id: 'c3', name: 'plan_route', arguments: {} },
          ],
        };
      }
      if (callIndex === 3) {
        // Verify tool result from plan_route was passed back
        const results = (params.input as Array<{ result?: string }>) || [];
        assert.ok(results.some((r) => typeof r.result === 'string' && r.result.includes('"found":true')));
        return {
          id: 'int_3',
          steps: [
            { type: 'function_call', id: 'c4', name: 'start_drive', arguments: {} },
          ],
        };
      }
      return {
        id: 'int_4',
        output_text: 'მარშრუტი ბორცვისკენ დაიგეგმა და მოძრაობა დაიწყო უსაფრთხო ზღვარში (18°).',
      };
    },
  };

  const res = await runAutonomousAgent(
    makeBaseBody('წადი იმ ბორცვთან, კრატერები და ციცაბო ფერდობები აარიდე'),
    { ip: '10.0.0.2', apiKey: 'test-key', client: mockClient }
  );

  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
  assert.equal(res.actions?.driveCommand, 'start');
  assert.equal(res.actions?.plannedRoute?.found, true);
  assert.equal(res.trace?.map((t) => t.toolName).join(','), 'set_constraints,set_goal,plan_route,start_drive');
});

test('goal on an impassable cliff refuses start_drive and explains failure', async () => {
  resetAgentRateLimits();
  let step = 0;
  const mockClient: InteractionLikeClient = {
    async createInteraction(params) {
      step++;
      if (step === 1) {
        return {
          id: 'c_1',
          steps: [
            {
              type: 'function_call',
              id: 'g1',
              name: 'set_goal',
              arguments: { feature: 'ციცაბო კლდე' },
            },
          ],
        };
      }
      if (step === 2) {
        return {
          id: 'c_2',
          steps: [{ type: 'function_call', id: 'p1', name: 'plan_route', arguments: {} }],
        };
      }
      if (step === 3) {
        const results = (params.input as Array<{ result?: string }>) || [];
        assert.ok(results.some((r) => typeof r.result === 'string' && r.result.includes('"found":false')));
        // Even if an LLM tried calling start_drive, server enforces refusal!
        return {
          id: 'c_3',
          steps: [{ type: 'function_call', id: 's1', name: 'start_drive', arguments: {} }],
        };
      }
      return {
        id: 'c_4',
        output_text: 'მიზანი ციცაბო კლდეზეა (22° ზღვარი დაირღვა) — მოძრაობა გაჩერებულია.',
      };
    },
  };

  const res = await runAutonomousAgent(makeBaseBody('ადი ყველაზე ციცაბო კლდეზე'), {
    ip: '10.0.0.3',
    apiKey: 'test-key',
    client: mockClient,
  });

  assert.equal(res.status, 200);
  assert.equal(res.actions?.plannedRoute?.found, false);
  assert.equal(res.actions?.driveCommand, 'none');
  const startStep = res.trace?.find((t) => t.toolName === 'start_drive');
  assert.equal(startStep?.ok, false);
});

test('nonsense Georgian command checks status without changing goal or driving', async () => {
  resetAgentRateLimits();
  let step = 0;
  const mockClient: InteractionLikeClient = {
    async createInteraction() {
      step++;
      if (step === 1) {
        return {
          id: 'n_1',
          steps: [{ type: 'function_call', id: 'st1', name: 'get_status', arguments: {} }],
        };
      }
      return {
        id: 'n_2',
        output_text: 'მოთხოვნა გაურკვეველია. გთხოვთ მიუთითოთ მიზანი (მაგ. ბორცვი, კოორდინატი ან დისტანცია).',
      };
    },
  };

  const res = await runAutonomousAgent(makeBaseBody('ასდფგჰ პიცა მთვარეზე 123'), {
    ip: '10.0.0.4',
    apiKey: 'test-key',
    client: mockClient,
  });

  assert.equal(res.status, 200);
  assert.equal(res.actions?.driveCommand, 'none');
  assert.equal(res.actions?.goalCell, undefined);
  assert.equal(res.trace?.length, 1);
  assert.equal(res.trace?.[0].toolName, 'get_status');
});

test('handles upstream Gemini error cleanly (502) and enforces per-IP rate limit (429)', async () => {
  resetAgentRateLimits();
  const failingClient: InteractionLikeClient = {
    async createInteraction() {
      throw new Error('503 Upstream unavailable');
    },
  };

  const errRes = await runAutonomousAgent(makeBaseBody('გეგმა შეადგინე'), {
    ip: '10.0.0.5',
    apiKey: 'test-key',
    client: failingClient,
  });
  assert.equal(errRes.status, 502);
  assert.equal(errRes.errorCode, 'GEMINI_UPSTREAM_ERROR');

  // Exhaust 20-request rate limit on a single IP
  for (let i = 0; i < 20; i++) {
    await runAutonomousAgent(makeBaseBody('ტესტი'), {
      ip: '10.0.0.99',
      apiKey: '',
    });
  }
  const limited = await runAutonomousAgent(makeBaseBody('ტესტი 21'), {
    ip: '10.0.0.99',
    apiKey: '',
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.errorCode, 'RATE_LIMITED');
});

test('getAgentHealthStatus reports configured/ready accurately', () => {
  const unconfigured = getAgentHealthStatus({ apiKey: '' });
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.ready, false);

  const placeholder = getAgentHealthStatus({ apiKey: 'MY_GEMINI_API_KEY' });
  assert.equal(placeholder.configured, false);

  const configured = getAgentHealthStatus({ apiKey: 'real-key', model: 'gemini-4-hydrogen' });
  assert.equal(configured.configured, true);
  assert.equal(configured.ready, true);
  assert.equal(configured.model, 'gemini-4-hydrogen');
});

test('phase=plan blocks start_drive before approval, returns structured steps & risks, and offers safe alternative on cliff refusal', async () => {
  resetAgentRateLimits();
  let turn = 0;
  const mockPlanClient: InteractionLikeClient = {
    async createInteraction() {
      turn++;
      if (turn === 1) {
        return {
          id: 'pl_1',
          steps: [
            { type: 'function_call', id: 'pc1', name: 'set_constraints', arguments: { maxSlope: 18, avoidCraters: true } },
            { type: 'function_call', id: 'pc2', name: 'set_goal', arguments: { feature: 'ბორცვი' } },
          ],
        };
      }
      if (turn === 2) {
        return {
          id: 'pl_2',
          steps: [
            { type: 'function_call', id: 'pc3', name: 'plan_route', arguments: {} },
            // Even if model tries calling start_drive in plan phase, server must refuse it!
            { type: 'function_call', id: 'pc4', name: 'start_drive', arguments: {} },
          ],
        };
      }
      return {
        id: 'pl_3',
        output_text: 'გეგმა შედგენილია 18° დახრილობის ზღვრით.',
      };
    },
  };

  const planRes = await runAutonomousAgent(
    { ...makeBaseBody('წადი ბორცვთან'), phase: 'plan' },
    { ip: '10.0.0.11', apiKey: 'test-key', client: mockPlanClient }
  );
  assert.equal(planRes.status, 200);
  assert.equal(planRes.actions?.driveCommand, 'none');
  assert.equal(planRes.plan?.status, 'ready');
  assert.ok((planRes.plan?.steps.length ?? 0) >= 3);
  assert.ok((planRes.plan?.whatCouldGoWrong.length ?? 0) >= 1);
  const blockedStart = planRes.trace?.find((t) => t.toolName === 'start_drive');
  assert.equal(blockedStart?.ok, false);

  // Now test cliff goal refusal with verified alternative suggestion
  let cliffTurn = 0;
  const mockCliffClient: InteractionLikeClient = {
    async createInteraction() {
      cliffTurn++;
      if (cliffTurn === 1) {
        return {
          id: 'cl_1',
          steps: [{ type: 'function_call', id: 'cg1', name: 'set_goal', arguments: { feature: 'ციცაბო კლდე' } }],
        };
      }
      if (cliffTurn === 2) {
        return {
          id: 'cl_2',
          steps: [{ type: 'function_call', id: 'cp1', name: 'plan_route', arguments: {} }],
        };
      }
      return {
        id: 'cl_3',
        output_text: 'კლდე მიუწვდომელია 22° ზღვრის გამო.',
      };
    },
  };

  const refusedRes = await runAutonomousAgent(
    { ...makeBaseBody('ადი ციცაბო კლდეზე'), phase: 'plan' },
    { ip: '10.0.0.12', apiKey: 'test-key', client: mockCliffClient }
  );
  assert.equal(refusedRes.status, 200);
  assert.equal(refusedRes.plan?.status, 'refused');
  assert.ok(refusedRes.plan?.alternativeSuggestion?.commandText);
});

test('phase=report falls back cleanly when key is missing and never fakes success if collisions > 0', async () => {
  resetAgentRateLimits();
  const base = makeBaseBody('ანგარიში');
  const reportRes = await runAutonomousAgent(
    {
      ...base,
      phase: 'report',
      runLog: {
        taskText: 'წადი ბორცვთან',
        siteLabel: 'Site01 ტესტი',
        outcome: 'completed',
        planDistanceKm: 0.2,
        actualDistanceKm: 0.24,
        planMaxSlopeDeg: 10,
        actualMaxSlopeDeg: 24,
        maxSlopeLimitDeg: 20,
        elapsedSec: 12.5,
        collisions: 2,
        replans: 1,
        rocksAvoided: 4,
        craterRimsAvoided: 1,
        planPath: [{ x: 7, y: 7 }, { x: 11, y: 3 }],
        actualPath: [{ x: 7, y: 7 }, { x: 11, y: 3 }],
        gridSize: 15,
        cellMeters: 20,
        heights: base.roverState.terrain.heights,
        goalCell: { x: 11, y: 3 },
        events: [],
      },
    },
    { ip: '10.0.0.13', apiKey: '' }
  );

  assert.equal(reportRes.status, 200);
  assert.equal(reportRes.ok, true);
  assert.equal(reportRes.report?.verdictKind, 'completed_with_collisions');
  assert.match(reportRes.report?.agentReportText ?? '', /0\.24/);
  assert.match(reportRes.report?.statisticalRocksNote ?? '', /სტატისტიკური/);
});

test('supports take_photo, schedule_photos, and list_photos tools in PLAN and REPORT phases', async () => {
  resetAgentRateLimits();
  let turn = 0;
  const mockPhotoAgent: InteractionLikeClient = {
    async createInteraction() {
      turn++;
      if (turn === 1) {
        return {
          id: 'ph_1',
          steps: [
            {
              type: 'function_call',
              id: 'sp_1',
              name: 'schedule_photos',
              arguments: { mode: 'at_features', features: ['crater_edge', 'rock'], label: 'გზის კვლევა' },
            },
            {
              type: 'function_call',
              id: 'sp_2',
              name: 'schedule_photos',
              arguments: { mode: 'every_km', everyKm: 0.5 },
            },
            {
              type: 'function_call',
              id: 'sg_1',
              name: 'set_goal',
              arguments: { feature: 'ბორცვი' },
            },
          ],
        };
      }
      if (turn === 2) {
        return {
          id: 'ph_2',
          steps: [
            { type: 'function_call', id: 'pr_1', name: 'plan_route', arguments: {} },
            { type: 'function_call', id: 'tp_1', name: 'take_photo', arguments: { label: 'სტარტის ხედი' } },
            { type: 'function_call', id: 'lp_1', name: 'list_photos', arguments: {} },
          ],
        };
      }
      return {
        id: 'ph_3',
        output_text: 'მარშრუტი და ფოტო-გრაფიკი მზადაა. ყველა კადრი სიმულაციური 3D რენდერია.',
      };
    },
  };

  const base = makeBaseBody('წადი ბორცვთან და გზაში კრატერებთან გადაიღე ფოტოები');
  const res = await runAutonomousAgent(
    {
      ...base,
      phase: 'plan',
      roverState: {
        ...base.roverState,
        photosSummary: [
          {
            id: 'photo_001',
            sequence: 1,
            timeUtc: '2026-12-17 08:00:00 UTC',
            latDeg: -89.45,
            lonDeg: -137.3,
            heightMeters: -1200,
            slopeDeg: 2.4,
            trigger: 'manual',
            label: 'საწყისი კადრი',
          },
        ],
      },
    },
    { ip: '10.0.0.21', apiKey: 'test-key', client: mockPhotoAgent }
  );

  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
  assert.equal(res.actions?.photoSchedule?.length, 2);
  assert.equal(res.actions?.photoSchedule?.[0].mode, 'at_features');
  assert.equal(res.actions?.photoSchedule?.[1].everyKm, 0.5);
  assert.equal(res.actions?.photoRequests?.[0].label, 'სტარტის ხედი');
  assert.equal(res.plan?.photoSchedule?.length, 2);
  assert.ok(res.plan?.steps.some((s) => s.includes('ფოტოგადაღება')));

  const listTrace = res.trace?.find((t) => t.toolName === 'list_photos');
  assert.equal(listTrace?.ok, true);
  assert.equal(listTrace?.result.count, 1);

  // Verify REPORT phase includes exact photo count & simulation disclosure
  const reportRes = await runAutonomousAgent(
    {
      ...base,
      phase: 'report',
      runLog: {
        missionId: 'mis_test_photos',
        taskText: 'ბორცვის კვლევა ფოტოებით',
        siteLabel: 'Site01 ტესტი',
        outcome: 'completed',
        planDistanceKm: 0.25,
        actualDistanceKm: 0.26,
        planMaxSlopeDeg: 11,
        actualMaxSlopeDeg: 12,
        maxSlopeLimitDeg: 22,
        elapsedSec: 18,
        collisions: 0,
        replans: 0,
        rocksAvoided: 2,
        craterRimsAvoided: 1,
        photosCount: 2,
        photos: [
          {
            id: 'p1',
            sequence: 1,
            timeUtc: '2026-12-17 08:01:00 UTC',
            latDeg: -89.451,
            lonDeg: -137.302,
            heightMeters: -1201,
            slopeDeg: 3.1,
            trigger: 'scheduled',
            label: 'კრატერის კიდე',
          },
          {
            id: 'p2',
            sequence: 2,
            timeUtc: '2026-12-17 08:02:00 UTC',
            latDeg: -89.454,
            lonDeg: -137.308,
            heightMeters: -1195,
            slopeDeg: 6.2,
            trigger: 'manual',
            label: 'ბორცვი',
          },
        ],
        planPath: [{ x: 7, y: 7 }, { x: 11, y: 3 }],
        actualPath: [{ x: 7, y: 7 }, { x: 11, y: 3 }],
        gridSize: 15,
        cellMeters: 20,
        heights: base.roverState.terrain.heights,
        goalCell: { x: 11, y: 3 },
        events: [],
      },
    },
    { ip: '10.0.0.22', apiKey: '' }
  );

  assert.equal(reportRes.status, 200);
  assert.equal(reportRes.report?.photosCount, 2);
  assert.match(reportRes.report?.agentReportText ?? '', /ფოტოები: 2 კადრი/);
  assert.match(reportRes.report?.agentReportText ?? '', /სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო/);
});

test('multi-waypoint tools (add_waypoint -> set_point_action -> optimize_order -> plan_mission) build verified plan and block unsafe start_mission', async () => {
  resetAgentRateLimits();
  let turn = 0;
  const mockMultiClient: InteractionLikeClient = {
    async createInteraction() {
      turn++;
      if (turn === 1) {
        return {
          id: 'mw_1',
          steps: [
            {
              type: 'function_call',
              id: 'aw1',
              name: 'add_waypoint',
              arguments: { cellX: 12, cellY: 7, label: 'შორი ბორცვი' },
            },
            {
              type: 'function_call',
              id: 'aw2',
              name: 'add_waypoint',
              arguments: { cellX: 8, cellY: 7, label: 'ახლო ვაკე', action: 'photo' },
            },
            {
              type: 'function_call',
              id: 'aw3',
              name: 'add_waypoint',
              arguments: { cellX: 13, cellY: 9, label: 'სადგური D' },
            },
          ],
        };
      }
      if (turn === 2) {
        return {
          id: 'mw_2',
          steps: [
            {
              type: 'function_call',
              id: 'spa1',
              name: 'set_point_action',
              arguments: { id: 'D', action: 'wait', waitSec: 6 },
            },
            {
              type: 'function_call',
              id: 'opt1',
              name: 'optimize_order',
              arguments: { mode: 'balanced', fixedEnd: false, returnToStart: true },
            },
            {
              type: 'function_call',
              id: 'pm1',
              name: 'plan_mission',
              arguments: { returnToStart: true },
            },
            {
              type: 'function_call',
              id: 'sm1',
              name: 'start_mission',
              arguments: {},
            },
          ],
        };
      }
      return {
        id: 'mw_3',
        output_text: 'მრავალწერტილიანი მისია A→B→C→D→A დაგეგმილია; გადალაგებით დაზოგილია მანძილი დადასტურებული A* ღირებულებით.',
      };
    },
  };

  const base = makeBaseBody('A-დან B-ზე, მერე C-ზე, D-ზე 6 წმ მოცდა და A-ში დაბრუნდი ოპტიმალური რიგით');
  const planRes = await runAutonomousAgent(
    { ...base, phase: 'plan' },
    { ip: '10.0.0.31', apiKey: 'test-key', client: mockMultiClient }
  );

  assert.equal(planRes.status, 200);
  assert.equal(planRes.ok, true);
  assert.equal(planRes.actions?.driveCommand, 'none');
  assert.equal(planRes.plan?.status, 'ready');
  assert.equal(planRes.plan?.waypoints?.length, 4);
  assert.equal(planRes.plan?.legs?.length, 4); // A->B, B->C, C->D, D->A
  assert.equal(planRes.plan?.returnToStart, true);
  assert.ok(planRes.plan?.optimization);

  const blockedStart = planRes.trace?.find((t) => t.toolName === 'start_mission');
  assert.equal(blockedStart?.ok, false);

  // Now verify start_mission also refuses to drive if a leg goes to the impassable cliff at (2,2)
  let unsafeTurn = 0;
  const mockUnsafeMulti: InteractionLikeClient = {
    async createInteraction() {
      unsafeTurn++;
      if (unsafeTurn === 1) {
        return {
          id: 'umw_1',
          steps: [
            {
              type: 'function_call',
              id: 'uaw1',
              name: 'add_waypoint',
              arguments: { cellX: 2, cellY: 2, label: 'კლდე B' },
            },
            {
              type: 'function_call',
              id: 'upm1',
              name: 'plan_mission',
              arguments: { returnToStart: false },
            },
            {
              type: 'function_call',
              id: 'usm1',
              name: 'start_mission',
              arguments: {},
            },
          ],
        };
      }
      return {
        id: 'umw_2',
        output_text: 'ეტაპი A→B კლდის გამო შეუძლებელია, მისია არ დაიწყო.',
      };
    },
  };

  const unsafeRes = await runAutonomousAgent(
    { ...base, phase: 'execute' },
    { ip: '10.0.0.32', apiKey: 'test-key', client: mockUnsafeMulti }
  );
  assert.equal(unsafeRes.status, 200);
  assert.equal(unsafeRes.actions?.driveCommand, 'none');
  assert.equal(unsafeRes.actions?.multiLegPlan?.allReachable, false);
  const refusedStart = unsafeRes.trace?.find((t) => t.toolName === 'start_mission');
  assert.equal(refusedStart?.ok, false);
});



