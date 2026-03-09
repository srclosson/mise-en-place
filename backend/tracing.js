// ── OpenTelemetry instrumentation ─────────────────────────────────────────────
// This file must be required FIRST via --require ./tracing.js
// It sets up auto-instrumentation for HTTP and manual spans for AI calls.

const { NodeSDK } = require("@opentelemetry/sdk-node");
const { OTLPTraceExporter } = require("@opentelemetry/exporter-trace-otlp-http");
const { OTLPMetricExporter } = require("@opentelemetry/exporter-metrics-otlp-http");
const { PeriodicExportingMetricReader } = require("@opentelemetry/sdk-metrics");
const { getNodeAutoInstrumentations } = require("@opentelemetry/auto-instrumentations-node");
const { resourceFromAttributes } = require("@opentelemetry/resources");
const { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } = require("@opentelemetry/semantic-conventions");

const OTEL_ENDPOINT = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
const OTEL_ENABLED = !!OTEL_ENDPOINT;

if (!OTEL_ENABLED) {
  console.log("OTel: disabled (OTEL_EXPORTER_OTLP_ENDPOINT not set)");
  module.exports = { tracer: null };
} else {
  console.log(`OTel: exporting to ${OTEL_ENDPOINT}`);

  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: process.env.OTEL_SERVICE_NAME || "mise-en-place-api",
    [ATTR_SERVICE_VERSION]: "1.0.0",
    "deployment.environment": process.env.NODE_ENV || "production",
  });

  const traceExporter = new OTLPTraceExporter({
    url: `${OTEL_ENDPOINT}/v1/traces`,
    headers: otelHeaders(),
  });

  const metricExporter = new OTLPMetricExporter({
    url: `${OTEL_ENDPOINT}/v1/metrics`,
    headers: otelHeaders(),
  });

  const sdk = new NodeSDK({
    resource,
    traceExporter,
    metricReader: new PeriodicExportingMetricReader({
      exporter: metricExporter,
      exportIntervalMillis: 15000,
    }),
    instrumentations: [
      getNodeAutoInstrumentations({
        // Reduce noise — skip fs and dns auto-instrumentation
        "@opentelemetry/instrumentation-fs": { enabled: false },
        "@opentelemetry/instrumentation-dns": { enabled: false },
      }),
    ],
  });

  sdk.start();
  console.log("OTel: SDK started");

  process.on("SIGTERM", () => sdk.shutdown());
  process.on("SIGINT", () => sdk.shutdown());

  module.exports = { tracer: require("@opentelemetry/api").trace.getTracer("mise-en-place") };
}

function otelHeaders() {
  // Support Bearer token auth for Grafana Cloud OTLP endpoint
  const token = process.env.OTEL_AUTH_TOKEN;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
