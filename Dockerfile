FROM oven/bun:1.2-alpine

WORKDIR /app
COPY package.json tsconfig.json ./
COPY packages ./packages

ENV NODE_ENV=production
ENV PORT=6969
ENV SUBMITTR_DB_PATH=/app/data/submittr.db

VOLUME ["/app/data"]
EXPOSE 6969

USER bun
CMD ["bun", "packages/server/src/index.ts"]
