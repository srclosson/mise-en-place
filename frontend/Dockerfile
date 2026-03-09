# ── Stage 1: Build ────────────────────────────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

# Accept Vite env vars as build args — baked into the bundle at build time
ARG VITE_FARO_URL=""
ARG VITE_FARO_APP_NAME="mise-en-place"
ENV VITE_FARO_URL=$VITE_FARO_URL
ENV VITE_FARO_APP_NAME=$VITE_FARO_APP_NAME

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# ── Stage 2: Serve ────────────────────────────────────────────────────────────
FROM nginx:alpine

RUN rm -rf /usr/share/nginx/html/*

COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
