import { expect, it } from "vitest";
import { langfuseExporterConfig } from "../../src/engine/telemetry.js";

it("builds a Langfuse OTLP endpoint with Basic auth from the environment", () => {
  const config = langfuseExporterConfig({
    LANGFUSE_BASE_URL: "https://us.cloud.langfuse.com/",
    LANGFUSE_PUBLIC_KEY: "pk-lf-1",
    LANGFUSE_SECRET_KEY: "sk-lf-2",
  });
  expect(config).toEqual({
    url: "https://us.cloud.langfuse.com/api/public/otel/v1/traces",
    headers: {
      Authorization: `Basic ${Buffer.from("pk-lf-1:sk-lf-2").toString("base64")}`,
      "x-langfuse-ingestion-version": "4",
    },
  });
});

it("is off when no Langfuse endpoint or credentials are configured", () => {
  expect(langfuseExporterConfig({})).toBeUndefined();
  expect(langfuseExporterConfig({ LANGFUSE_BASE_URL: "https://x" })).toBeUndefined();
  expect(langfuseExporterConfig({ LANGFUSE_PUBLIC_KEY: "a", LANGFUSE_SECRET_KEY: "b" })).toBeUndefined();
});
