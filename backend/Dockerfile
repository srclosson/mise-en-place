FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js .
COPY tracing.js .         

# Data directory for SQLite — mount a PVC here
RUN mkdir -p /app/data

EXPOSE 3001

CMD ["node", "server.js"]