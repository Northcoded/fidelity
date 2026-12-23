FROM python:3.13-slim
LABEL org.opencontainers.image.source=https://github.com/Northcoded/fidelity
WORKDIR /fidelity
COPY box/requirements.txt box/
RUN pip install --no-cache-dir --disable-pip-version-check -r box/requirements.txt
COPY server.py ./
COPY box box
COPY app app
ARG VERSION=container
RUN echo "$VERSION" > VERSION && mkdir -p /data/covers
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 FIDELITY_ADDRESS=""
VOLUME /data
EXPOSE 8080 8799
STOPSIGNAL SIGINT
CMD ["python", "server.py", "--host", "0.0.0.0", "--app", "app", "--covers", "/data/covers", "--state", "/data/state"]
