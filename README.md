# Mise en Place 🍲

A living recipe book — each recipe is a conversation with an AI that helps you refine it over time. Recipes and conversation history are persisted in SQLite.

## Project Structure

```
mise-en-place/
├── frontend/               # React + Vite (served by nginx)
│   ├── src/App.jsx         # Full UI
│   ├── vite.config.js      # Proxies /api → localhost:3001 in dev
│   ├── nginx.conf          # Proxies /api → backend in Docker/k8s
│   ├── Dockerfile
│   └── package.json
├── backend/                # Express + SQLite + Anthropic/Ollama
│   ├── server.js
│   ├── Dockerfile
│   └── .env.example
├── docker-compose.yml      # Easiest way to run locally
├── .env.example            # Copy to .env for Docker Compose
├── k8s.yaml                # Full k8s manifests
└── port-forward.sh         # k8s port-forward helper
```

## Docker Compose (easiest)

```bash
cp .env.example .env
# Edit .env — set ANTHROPIC_API_KEY or switch AI_PROVIDER to ollama

docker compose up --build
# → http://localhost:8080
```

To switch AI tiers, edit `.env` and restart the API:
```bash
docker compose restart api
```

## Local Development (no Docker)

**1. Start the backend:**
```bash
cd backend
cp .env.example .env
# Add your ANTHROPIC_API_KEY to .env
npm install
npm run dev
# → http://localhost:3001
```

**2. Start the frontend:**
```bash
cd frontend
npm install
npm run dev
# → http://localhost:5173
# /api calls are automatically proxied to :3001
```

## AI Tiers

| Tier | Provider | Model | Notes |
|------|----------|-------|-------|
| 1 | Anthropic | `claude-sonnet-4-20250514` | Best quality, use while developing new recipes |
| 2 | Ollama cloud | `qwen3.5:cloud` | Near-Anthropic quality, lower cost |
| 3 | Ollama local | `qwen3.5:35b` | Free, runs on RTX 3090s, great for established recipes |
| 4 | Ollama local | `qwen3.5:9b` | Fastest, fine for simple conversations |

Switch tiers by changing `AI_PROVIDER` and `OLLAMA_MODEL` in `.env` (Docker Compose) or `k8s.yaml` (Kubernetes).

## Kubernetes Deploy

```bash
# Build and push images
docker build -t your-registry/mise-en-place-frontend:latest ./frontend
docker push your-registry/mise-en-place-frontend:latest

docker build -t your-registry/mise-en-place-api:latest ./backend
docker push your-registry/mise-en-place-api:latest

# Create secret (don't commit your key)
kubectl create namespace mise-en-place
kubectl create secret generic mise-en-place-secrets \
  --namespace mise-en-place \
  --from-literal=ANTHROPIC_API_KEY=sk-ant-...

# Deploy
kubectl apply -f k8s.yaml
```

Ingress routes `/api/*` → backend, `/` → frontend at `recipes.srclos.zone`.

## Port forwarding (in-cluster testing)

```bash
chmod +x port-forward.sh && ./port-forward.sh
# Frontend → http://localhost:8080
# API      → http://localhost:3001
```

## Observability

### Backend — OpenTelemetry

Set `OTEL_EXPORTER_OTLP_ENDPOINT` to enable traces and metrics. Leave it blank to disable entirely — zero overhead.

```bash
# Local LGTM stack
OTEL_EXPORTER_OTLP_ENDPOINT=http://tempo.srclos.zone:4318

# Grafana Cloud (add bearer token too)
OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp-gateway-prod-ca-east-0.grafana.net/otlp
OTEL_AUTH_TOKEN=your-grafana-cloud-token
```

Every HTTP request is auto-traced. AI calls get their own spans with attributes:
- `ai.provider` — `anthropic` or `ollama`
- `ai.model` — exact model string
- `ai.duration_ms` — how long the call took
- `recipe.id` — which recipe the conversation is for
- `ai.max_tokens`

The `/metrics` endpoint is always available for Prometheus scraping. It exposes `ai_provider_info` (which provider/model is active) plus process uptime.

### Frontend — Grafana Faro

`VITE_FARO_URL` is baked in at build time. Set it before building:

```bash
# Docker Compose — set in .env then rebuild
VITE_FARO_URL=https://faro-collector.../collect/abc123
docker compose up --build frontend

# Kubernetes — pass as build arg
docker build --build-arg VITE_FARO_URL=https://... ./frontend
```

Faro captures:
- JS errors and unhandled promise rejections (automatic)
- Web vitals — LCP, FID, CLS (automatic)
- Custom events: `recipe.created`, `chat.message_sent`, `recipe.updated`, `recipe.deleted`

If `VITE_FARO_URL` is not set, the SDK loads but does nothing — no data is sent.
