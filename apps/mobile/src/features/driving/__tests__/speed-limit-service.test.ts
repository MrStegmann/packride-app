import { describe, expect, it, vi } from "vitest";
import type { LocationSampleMeta } from "../services/location-service.ts";
import {
  CACHE_GRID_STEP_DEG,
  DEFAULT_SPEED_LIMIT_COOLDOWN_MS,
  DEFAULT_SPEED_LIMIT_MIN_MOVE_M,
  extractRoadMetaFromValhallaLocate,
  SpeedLimitService,
} from "../services/speed-limit-service.ts";

function makeLocateResponse(
  edges: Array<{
    distance: number;
    heading?: number;
    speedLimit?: number;
    classification?: string;
    use?: string;
    motorcycleAccess?: boolean;
  }>,
) {
  return [
    {
      edges: edges.map((e) => ({
        distance: e.distance,
        heading: e.heading ?? 0,
        edge_info: {
          speed_limit: e.speedLimit ?? 0,
        },
        edge: {
          classification: {
            classification: e.classification ?? "unknown",
            use: e.use ?? "road",
          },
          access: {
            motorcycle: e.motorcycleAccess ?? true,
          },
        },
      })),
    },
  ];
}

describe("extractRoadMetaFromValhallaLocate", () => {
  it("extracts explicit OSM speed limit and road class", () => {
    const payload = makeLocateResponse([
      { distance: 8, speedLimit: 50, classification: "tertiary" },
    ]);
    expect(extractRoadMetaFromValhallaLocate(payload)).toEqual({
      maxspeedKmh: 50,
      roadClass: "tertiary",
    });
  });

  it("maps road class fallback when speed_limit is 0 or absent", () => {
    const cases: Array<[string, string, string]> = [
      ["motorway", "road", "motorway"],
      ["trunk", "road", "trunk"],
      ["primary", "road", "primary"],
      ["secondary", "road", "secondary"],
      ["tertiary", "road", "tertiary"],
      ["unclassified", "road", "unclassified"],
      ["residential", "road", "residential"],
      ["service_other", "road", "service"],
      ["residential", "living_street", "living_street"],
    ];

    for (const [classification, use, expected] of cases) {
      const payload = makeLocateResponse([
        { distance: 5, speedLimit: 0, classification, use },
      ]);
      expect(extractRoadMetaFromValhallaLocate(payload)).toEqual({
        maxspeedKmh: null,
        roadClass: expected,
      });
    }
  });

  it("prefers drivable motorcycle edges over footways", () => {
    const payload = makeLocateResponse([
      {
        distance: 2,
        speedLimit: 0,
        classification: "service_other",
        use: "footway",
      },
      {
        distance: 14,
        speedLimit: 30,
        classification: "residential",
        use: "road",
      },
    ]);
    expect(extractRoadMetaFromValhallaLocate(payload)).toEqual({
      maxspeedKmh: 30,
      roadClass: "residential",
    });
  });

  it("tie-breaks close edges using pointer heading", () => {
    const payload = makeLocateResponse([
      {
        distance: 5,
        heading: 180,
        speedLimit: 120,
        classification: "motorway",
      },
      {
        distance: 8,
        heading: 90,
        speedLimit: 50,
        classification: "secondary",
      },
    ]);
    expect(extractRoadMetaFromValhallaLocate(payload, 92)).toEqual({
      maxspeedKmh: 50,
      roadClass: "secondary",
    });
  });

  it("returns null for empty, far, or unknown payloads", () => {
    expect(extractRoadMetaFromValhallaLocate(null)).toBeNull();
    expect(extractRoadMetaFromValhallaLocate([])).toBeNull();
    expect(
      extractRoadMetaFromValhallaLocate(
        makeLocateResponse([
          { distance: 250, speedLimit: 90, classification: "primary" },
        ]),
      ),
    ).toBeNull();
    expect(
      extractRoadMetaFromValhallaLocate(
        makeLocateResponse([
          { distance: 5, speedLimit: 0, classification: "unknown" },
        ]),
      ),
    ).toBeNull();
  });
});

describe("SpeedLimitService", () => {
  it("uses relaxed default throttling thresholds and grid step", () => {
    expect(DEFAULT_SPEED_LIMIT_COOLDOWN_MS).toBe(8_000);
    expect(DEFAULT_SPEED_LIMIT_MIN_MOVE_M).toBe(80);
    expect(CACHE_GRID_STEP_DEG).toBe(0.0005);
  });

  it("fetches immediately on first fix, emits changes, and throttles nearby repeats", async () => {
    let nowMs = 1_000;
    const emitted: LocationSampleMeta[] = [];
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify(
          makeLocateResponse([
            { distance: 4, speedLimit: 30, classification: "residential" },
          ]),
        ),
        { status: 200 },
      ),
    );

    const service = new SpeedLimitService({
      fetchImpl: fetchMock,
      now: () => nowMs,
      cooldownMs: 2_500,
      minMoveM: 25,
      onRoadMetaChange: (m) => emitted.push(m),
    });

    const first = await service.handleLocation(
      { lat: 36.7376, lng: -4.4328 },
      { headingDeg: 45 },
    );
    expect(first).toEqual({ maxspeedKmh: 30, roadClass: "residential" });
    expect(emitted).toEqual([{ maxspeedKmh: 30, roadClass: "residential" }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Same cell -> cache hit, no extra fetch and no duplicate emit.
    const cached = await service.handleLocation({ lat: 36.73761, lng: -4.43281 });
    expect(cached).toEqual({ maxspeedKmh: 30, roadClass: "residential" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(emitted).toHaveLength(1);

    // Moved > 25 m but within cooldown -> throttled.
    nowMs += 500;
    const throttled = await service.handleLocation({ lat: 36.738, lng: -4.4328 });
    expect(throttled).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After cooldown and moved to a new road -> fetches and emits new speed limit.
    nowMs += 3_000;
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify(
          makeLocateResponse([
            { distance: 6, speedLimit: 120, classification: "motorway" },
          ]),
        ),
        { status: 200 },
      ),
    );
    const second = await service.handleLocation({ lat: 36.739, lng: -4.4328 });
    expect(second).toEqual({ maxspeedKmh: 120, roadClass: "motorway" });
    expect(emitted).toEqual([
      { maxspeedKmh: 30, roadClass: "residential" },
      { maxspeedKmh: 120, roadClass: "motorway" },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("handles network failures gracefully without throwing", async () => {
    const emitted: LocationSampleMeta[] = [];
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new Error("offline");
    });

    const service = new SpeedLimitService({
      fetchImpl: fetchMock,
      onRoadMetaChange: (m) => emitted.push(m),
    });

    const res = await service.handleLocation({ lat: 36.7213, lng: -4.4214 });
    expect(res).toBeNull();
    expect(emitted).toHaveLength(0);
  });

  it("clears cache and state on reset()", async () => {
    const emitted: LocationSampleMeta[] = [];
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify(
          makeLocateResponse([
            { distance: 4, speedLimit: 50, classification: "tertiary" },
          ]),
        ),
        { status: 200 },
      ),
    );

    const service = new SpeedLimitService({
      fetchImpl: fetchMock,
      onRoadMetaChange: (m) => emitted.push(m),
    });

    await service.handleLocation({ lat: 36.7186, lng: -4.4202 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(emitted).toHaveLength(1);

    service.reset();

    await service.handleLocation({ lat: 36.7186, lng: -4.4202 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(emitted).toHaveLength(2);
  });
});
