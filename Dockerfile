#
# example-image-service: express backend (quote/gallery/callback) run via tsx.
#   docker build -f example-image-service/Dockerfile -t serviceconstructor-image-service:latest example-image-service/
#
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/src ./src
COPY --from=build /app/package.json /app/tsconfig.json ./
ENV PORT=4000
EXPOSE 4000
CMD ["npx", "tsx", "src/index.ts"]
