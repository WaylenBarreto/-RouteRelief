FROM node:22-slim AS web-build
WORKDIR /web

ARG VITE_API_BASE_URL=""
ARG VITE_DASHBOARD_URL="http://127.0.0.1:5173/"
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_DASHBOARD_URL=$VITE_DASHBOARD_URL

COPY backend/web/package*.json ./
RUN npm ci
COPY backend/web/ ./
RUN npm run build

FROM python:3.14-slim
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PORT=8000

COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/backend ./backend
COPY backend/data ./data
COPY backend/web/public ./web/public
COPY --from=web-build /web/dist ./web/dist

EXPOSE 8000
CMD ["sh", "-c", "uvicorn backend.app:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1 --proxy-headers --forwarded-allow-ips='*'"]
