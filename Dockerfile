# The network that reads depth from a cover (MiDaS 2.1 by Intel ISL, MIT licence), made a quarter of the size.
FROM python:3.13-slim AS depth
RUN pip install --no-cache-dir --disable-pip-version-check onnx numpy
ADD --checksum=sha256:360583846cc3d0bac9c1735313a32140956b1badf20badc6ab9caf662136587d https://github.com/isl-org/MiDaS/releases/download/v2_1/model-f6b98070.onnx /full.onnx
COPY box/shrink_depth.py /
RUN python /shrink_depth.py /full.onnx /depth.onnx

FROM python:3.13-slim
LABEL org.opencontainers.image.source=https://github.com/Northcoded/fidelity
WORKDIR /fidelity
COPY box/requirements.txt box/
COPY box/requirements-depth.txt box/
RUN pip install --no-cache-dir --disable-pip-version-check -r box/requirements.txt -r box/requirements-depth.txt
COPY --from=depth /depth.onnx /models/depth.onnx
COPY server.py ./
COPY box box
COPY app app
ARG VERSION=container
RUN echo "$VERSION" > VERSION && mkdir -p /data/covers
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 FIDELITY_ADDRESS="" FIDELITY_DEPTH=/models/depth.onnx
VOLUME /data
EXPOSE 8080 8799
STOPSIGNAL SIGINT
CMD ["python", "server.py", "--host", "0.0.0.0", "--app", "app", "--covers", "/data/covers", "--state", "/data/state"]
