import {
  createErrorResponse,
  ErrorResponseSchema,
  FuelTypeSchema,
  getErrorHttpStatus,
} from "@packride/shared-types";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

Deno.test("Deno dual-resolution smoke: imports @packride/shared-types from source", () => {
  const errorEnvelope = createErrorResponse(
    "GEO_OUT_OF_COVERAGE",
    "Consulta fuera de cobertura de España.",
    { corridor: "Fuengirola-Malaga" },
  );

  const parsedError = ErrorResponseSchema.safeParse(errorEnvelope);
  assert(parsedError.success, "Expected ErrorResponseSchema to accept envelope");
  assert(
    getErrorHttpStatus("GEO_OUT_OF_COVERAGE") === 422,
    "Expected GEO_OUT_OF_COVERAGE to map to HTTP 422",
  );

  const parsedFuel = FuelTypeSchema.safeParse("gasolina_95");
  assert(parsedFuel.success, "Expected FuelTypeSchema to accept gasolina_95");

  const invalidFuel = FuelTypeSchema.safeParse("glp");
  assert(!invalidFuel.success, "Expected FuelTypeSchema to reject glp");
});
