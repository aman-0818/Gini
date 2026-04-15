FROM python:3.11-slim

# System-level build dependencies (needed for psycopg2, cryptography, PyMuPDF)
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libpq-dev \
    libssl-dev \
    libffi-dev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python dependencies first (separate layer — cached unless requirements.txt changes)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application source
COPY . .

# Collect static files at build time so the image is self-contained
RUN python manage.py collectstatic --noinput --settings=multimodel.settings || true

# Create a non-root user; Django should never run as root in production
RUN useradd -m -u 1000 appuser && chown -R appuser:appuser /app
USER appuser

# Create directories that Django writes to at runtime
RUN mkdir -p /app/logs /app/media

# Health check — hits the existing /api/health/ endpoint
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/health/')"

# Expose port used by uvicorn
EXPOSE 8000

# Run migrations then start uvicorn ASGI server.
# --workers 4 means 4 separate OS processes, each handling requests independently.
# Async views (SSE stream) work correctly under ASGI without blocking other requests.
CMD ["sh", "-c", "python manage.py migrate && uvicorn multimodel.asgi:application --host 0.0.0.0 --port 8000 --workers 4"]
