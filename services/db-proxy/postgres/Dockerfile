# Build stage
# Runs on the build machine and cross-compiles for the target platform
FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS builder
ARG TARGETOS TARGETARCH

WORKDIR /build

# Copy shared module first
COPY shared ./shared

# Copy service-specific files to maintain directory structure
COPY postgres ./postgres

WORKDIR /build/postgres

RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download

ARG VERSION=dev
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build \
      -ldflags="-s -w -X github.com/dokkimi/dokkimi/services/db-proxy/shared.Version=${VERSION}" \
      -trimpath \
      -o /build/db-proxy-postgres \
      .

# Get ca-certificates from Alpine
# Only provides the CA certificate file, so it runs on the build machine too
FROM --platform=$BUILDPLATFORM alpine:3.21 AS certs
RUN apk --no-cache add ca-certificates

# Runtime stage - scratch with only binary and ca-certificates
FROM scratch
COPY --from=certs /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=builder /build/db-proxy-postgres /db-proxy
ENTRYPOINT ["/db-proxy"]

