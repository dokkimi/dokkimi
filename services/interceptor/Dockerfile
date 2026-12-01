# Build stage
# Runs on the build machine and cross-compiles for the target platform
FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS builder
ARG TARGETOS TARGETARCH

WORKDIR /app

# Copy go mod files
COPY go.mod go.sum* ./

# Download dependencies
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download

# Copy source code
COPY . .

# Build the application
ARG VERSION=dev
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build \
      -installsuffix cgo \
      -ldflags="-s -w -X main.Version=${VERSION}" \
      -trimpath \
      -o interceptor \
      .

# Get ca-certificates from Alpine
# Only provides the CA certificate file, so it runs on the build machine too
FROM --platform=$BUILDPLATFORM alpine:3.21 AS certs
RUN apk --no-cache add ca-certificates

# Runtime stage - scratch with only binary and ca-certificates
FROM scratch
COPY --from=certs /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=builder /app/interceptor /interceptor
EXPOSE 80
ENTRYPOINT ["/interceptor"]

