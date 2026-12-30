import { describe, expect, it } from "vitest";
import { computeCorridorBounds, decodePolyline6, encodePolyline6 } from "../index.ts";

describe("polyline6 codec", () => {
  it("handles empty inputs", () => {
    expect(encodePolyline6([])).toBe("");
    expect(decodePolyline6("")).toEqual([]);
  });

  it("round-trips coordinates with 1e-6 precision", () => {
    const input = [
      { lat: 36.541712, lng: -4.624705 },
      { lat: 36.620103, lng: -4.502219 },
      { lat: 36.721308, lng: -4.421401 },
    ];
    const encoded = encodePolyline6(input);
    expect(encoded.length).toBeGreaterThan(0);

    const decoded = decodePolyline6(encoded);
    expect(decoded).toHaveLength(input.length);
    for (let i = 0; i < input.length; i++) {
      expect(decoded[i]!.lat).toBeCloseTo(input[i]!.lat, 6);
      expect(decoded[i]!.lng).toBeCloseTo(input[i]!.lng, 6);
    }
  });

  it("stops cleanly on truncated encoded input", () => {
    const encoded = encodePolyline6([
      { lat: 40.4168, lng: -3.7038 },
      { lat: 41.3874, lng: 2.1686 },
    ]);
    const truncatedLat = encoded.slice(0, 1);
    expect(decodePolyline6(truncatedLat)).toEqual([]);

    const truncatedLng = encoded.slice(0, 6);
    const partial = decodePolyline6(truncatedLng);
    expect(partial.length).toBeLessThanOrEqual(1);
  });
});

describe("computeCorridorBounds", () => {
  it("returns empty array for empty input", () => {
    expect(computeCorridorBounds("")).toEqual([]);
    expect(computeCorridorBounds([])).toEqual([]);
  });

  it("computes single padded bounds for short or 1-point routes", () => {
    const bounds = computeCorridorBounds([{ lat: 36.5, lng: -4.6 }], 2000);
    expect(bounds).toHaveLength(1);
    const [[swLng, swLat], [neLng, neLat]] = bounds[0]!;
    expect(swLat).toBeLessThan(36.5);
    expect(neLat).toBeGreaterThan(36.5);
    expect(swLng).toBeLessThan(-4.6);
    expect(neLng).toBeGreaterThan(-4.6);
  });

  it("segments long diagonal routes from polyline6 string", () => {
    const points = Array.from({ length: 25 }, (_, i) => ({
      lat: 36.5 + i * 0.2,
      lng: -4.6 + i * 0.2,
    }));
    const encoded = encodePolyline6(points);
    const bounds = computeCorridorBounds(encoded, 2000, 6);

    expect(bounds).toHaveLength(6);
    // First segment covers south-west start, last covers north-east end.
    expect(bounds[0]![0][1]).toBeLessThan(36.5);
    expect(bounds[5]![1][1]).toBeGreaterThan(36.5 + 24 * 0.2);
  });

  it("clamps coordinates to valid WGS84 range and handles maxSegments=1", () => {
    const bounds = computeCorridorBounds(
      [
        { lat: -89.99, lng: -179.99 },
        { lat: 89.99, lng: 179.99 },
      ],
      50_000,
      1,
    );
    expect(bounds).toHaveLength(1);
    expect(bounds[0]![0][0]).toBe(-180);
    expect(bounds[0]![0][1]).toBe(-90);
    expect(bounds[0]![1][0]).toBe(180);
    expect(bounds[0]![1][1]).toBe(90);
  });
});
