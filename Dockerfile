FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-slim
# Noto fonts draw Hindi and other Indian scripts on ad images.
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-core fontconfig && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production TZ=Asia/Kolkata PORT=8080
WORKDIR /app
COPY --from=build /app ./
EXPOSE 8080
CMD ["sh", "-c", "npm run db:migrate && npm run db:seed && npx next start -p ${PORT}"]
