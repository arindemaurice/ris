FROM python:3.12-slim
RUN groupadd --gid 10001 ris && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin ris
WORKDIR /app
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt
COPY backend/app.py backend/setup.py backend/worker.py backend/migrate_sqlite_to_postgres.py backend/migrations_runner.py backend/.env.example /app/backend/
COPY backend/radius /app/backend/radius
COPY backend/migrations /app/backend/migrations
COPY index.html manifest.webmanifest service-worker.js offline.html /app/
COPY frontend /app/frontend
RUN mkdir -p /data && chown -R ris:ris /data /app
USER ris
WORKDIR /app/backend
ENV RIS_ENV=production HOST=0.0.0.0 PORT=8000 RIS_DB_PATH=/data/ris.db
VOLUME ["/data"]
EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "127.0.0.1"]
