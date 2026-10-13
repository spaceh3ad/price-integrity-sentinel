# Build stage: compile TypeScript to JavaScript
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json forta.config.json ./
COPY src ./src
RUN npm run build

# Final stage: compiled JavaScript + production dependencies.
# Forta's runtime resolves the agent at <outDir>/agent (see tsconfig outDir=dist),
# so dist/ and tsconfig.json must be present; the scan node runs `run --prod`.
FROM node:20-alpine
ENV NODE_ENV=production
# Uncomment to enable agent logs in the Forta App:
# LABEL "network.forta.settings.agent-logs.enable"="true"
WORKDIR /app
COPY package*.json ./
# The Forta runtime resolves the agent at <root>/src/agent (or <outDir>/agent when
# a TS project is detected). Copying the compiled output into ./src matches the
# starter-project convention and avoids needing tsconfig at runtime. Registry JSON
# is read at runtime via require(), so it ships alongside the compiled output.
COPY --from=builder /app/dist ./src
RUN npm ci --omit=dev
CMD [ "npm", "run", "start:prod" ]
