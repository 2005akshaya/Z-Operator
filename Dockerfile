FROM node:24.18.0-bookworm-slim AS web-build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts ./
COPY src/ src/
ARG VITE_RECOVERY_CODE_MODE=false
RUN VITE_API_MODE=http VITE_RECOVERY_CODE_MODE=$VITE_RECOVERY_CODE_MODE npm run build

FROM python:3.12-slim-bookworm
WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    PLAYWRIGHT_BROWSERS_PATH=/opt/pw \
    PATH="/app/.venv/bin:$PATH" \
    ZO_ENV=production \
    ZO_PLANE=cloud \
    ZO_FREE_ONLY=true \
    ZO_COOKIE_SECURE=true \
    ZO_ALLOW_SELF_REGISTRATION=false \
    ZO_ALLOW_SYNTHETIC_ADAPTERS=false \
    ZO_EMBEDDED_WORKER_ENABLED=true \
    ZO_AUTH_RATE_LIMIT_PER_MINUTE=20 \
    ZO_ARTIFACT_BACKEND=supabase \
    ZO_WEB_DIST=/app/dist
COPY backend/pyproject.toml backend/uv.lock ./
RUN python -m pip install --no-cache-dir uv==0.13.7 \
    && uv sync --locked --no-dev --no-install-project --extra runner \
    && python -m playwright install --with-deps --only-shell chromium
COPY fixtures/browser_sites/synthetic-crm/*.html /fixtures/browser_sites/synthetic-crm/
COPY backend/z_operator/ z_operator/
COPY backend/alembic.ini ./
COPY backend/migrations/ migrations/
COPY --from=web-build /build/dist/ dist/
COPY apps/extension/ apps/extension/
COPY companion/ companion/
RUN python companion/build_reader.py
USER 10001
EXPOSE 10000
CMD ["uvicorn", "z_operator.main:app", "--host", "0.0.0.0", "--port", "10000"]
