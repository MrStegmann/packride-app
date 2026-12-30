export interface LatLng {
  lat: number;
  lng: number;
}

const POLYLINE6_PRECISION = 1e6;

function encodeSignedValue(value: number): string {
  let encoded = "";
  let v = value < 0 ? ~(value << 1) : value << 1;
  while (v >= 0x20) {
    encoded += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>= 5;
  }
  encoded += String.fromCharCode(v + 63);
  return encoded;
}

/**
 * Encodes an array of `{ lat, lng }` coordinates into a precision-6 polyline string (`polyline6`).
 */
export function encodePolyline6(points: readonly LatLng[]): string {
  if (points.length === 0) {
    return "";
  }

  let output = "";
  let prevLat = 0;
  let prevLng = 0;

  for (const point of points) {
    const lat = Math.round(point.lat * POLYLINE6_PRECISION);
    const lng = Math.round(point.lng * POLYLINE6_PRECISION);
    output += encodeSignedValue(lat - prevLat);
    output += encodeSignedValue(lng - prevLng);
    prevLat = lat;
    prevLng = lng;
  }

  return output;
}

/**
 * Decodes a precision-6 polyline string (`polyline6`) into `{ lat, lng }` coordinates.
 */
export function decodePolyline6(encoded: string): LatLng[] {
  if (!encoded) {
    return [];
  }

  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;

    do {
      if (index >= encoded.length) {
        return points;
      }
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    shift = 0;
    result = 0;

    do {
      if (index >= encoded.length) {
        return points;
      }
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    points.push({
      lat: lat / POLYLINE6_PRECISION,
      lng: lng / POLYLINE6_PRECISION,
    });
  }

  return points;
}
