import { z } from "zod";

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ISO_UTC_TIMESTAMP_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|\+00:00)$/;

function isValidUtcCalendarDate(value: string): boolean {
  const match = ISO_UTC_TIMESTAMP_REGEX.exec(value);
  if (!match) {
    return false;
  }

  const parsedMs = Date.parse(value);
  if (Number.isNaN(parsedMs)) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  const date = new Date(parsedMs);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  );
}

export const UuidV4Schema = z
  .string()
  .uuid("Must be a valid UUID string.")
  .regex(UUID_V4_REGEX, "Must be a valid RFC 4122 UUID v4.");

export type UuidV4 = z.infer<typeof UuidV4Schema>;

export const IsoUtcTimestampSchema = z
  .string()
  .regex(
    ISO_UTC_TIMESTAMP_REGEX,
    "Must be an ISO-8601 UTC timestamp ending in 'Z' or '+00:00'.",
  )
  .refine(isValidUtcCalendarDate, "Must represent a valid UTC calendar date and time.");

export type IsoUtcTimestamp = z.infer<typeof IsoUtcTimestampSchema>;
