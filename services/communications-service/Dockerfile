# syntax=docker/dockerfile:1
# ==============================================================================
# SwiftDrop Communications Service Container Image (Issue #128)
# Multi-stage reproducible build for Communications Microservice (Java 21)
# ==============================================================================

# Build Stage
FROM eclipse-temurin:21-jdk-jammy AS builder

WORKDIR /build

# Copy shared contracts and libraries
COPY contracts/grpc contracts/grpc
COPY shared/proto-contracts shared/proto-contracts
COPY shared/security-adapter shared/security-adapter

# Bootstrap the pinned Maven distribution with one retry before building shared dependencies.
RUN chmod +x shared/proto-contracts/mvnw && \
    chmod +x shared/security-adapter/mvnw && \
    (cd shared/proto-contracts && (./mvnw -B --version || (sleep 8 && ./mvnw -B --version))) && \
    (cd shared/proto-contracts && ./mvnw -B clean install -DskipTests) && \
    (cd shared/security-adapter && ./mvnw -B clean install -DskipTests)

# Copy service source
COPY services/communications-service services/communications-service

# Build executable Spring Boot JAR
RUN chmod +x services/communications-service/mvnw && \
    (cd services/communications-service && ./mvnw -B clean package -DskipTests) && \
    cp services/communications-service/target/communications-service-*.jar /build/app.jar

# Runtime Stage
FROM eclipse-temurin:21-jre-jammy

LABEL org.opencontainers.image.title="SwiftDrop Communications Service" \
      org.opencontainers.image.description="Durable notifications, recipient resolution, and signed merchant webhooks" \
      org.opencontainers.image.source="https://github.com/Suthankan1/swiftdrop" \
      org.opencontainers.image.licenses="Apache-2.0"

# Non-root execution and base OS security hardening (remediates CVE-2026-109518 in apt/libapt-pkg6.0)
RUN (apt-get update || (sleep 2 && apt-get update)) && \
    DEBIAN_FRONTEND=noninteractive apt-get --only-upgrade install -y apt libapt-pkg6.0 && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd -g 10001 swiftdrop && \
    useradd -u 10001 -g swiftdrop -d /home/swiftdrop -m -s /sbin/nologin swiftdrop

WORKDIR /app

COPY --from=builder --chown=swiftdrop:swiftdrop /build/app.jar /app/app.jar

USER 10001:10001

EXPOSE 8084

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8084/actuator/health || exit 1

ENTRYPOINT ["java", "-XX:+UseContainerSupport", "-XX:MaxRAMPercentage=75.0", "-jar", "/app/app.jar"]
