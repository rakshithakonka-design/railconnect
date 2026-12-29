# Build the React frontend
FROM node:22-bookworm-slim AS frontend
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY vite.config.ts tsconfig.json index.html ./
COPY src ./src
COPY public ./public
RUN npm run build

# Build mongo-c-driver and the official MongoDB C++ driver
FROM debian:bookworm-slim AS cpp-builder
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential cmake pkg-config git ca-certificates curl python3 \
    libssl-dev libsasl2-dev libcurl4-openssl-dev zlib1g-dev ninja-build \
    && rm -rf /var/lib/apt/lists/*

ARG MONGO_C_DRIVER_VERSION=2.0.2
ARG MONGO_CXX_DRIVER_VERSION=4.1.1
RUN curl -fsSL "https://github.com/mongodb/mongo-c-driver/releases/download/${MONGO_C_DRIVER_VERSION}/mongo-c-driver-${MONGO_C_DRIVER_VERSION}.tar.gz" \
    -o /tmp/mongo-c-driver.tar.gz \
    && mkdir -p /tmp/mongo-c-driver \
    && tar -xzf /tmp/mongo-c-driver.tar.gz --strip-components=1 -C /tmp/mongo-c-driver \
    && cmake -S /tmp/mongo-c-driver -B /tmp/mongo-c-driver/build \
      -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_INSTALL_PREFIX=/usr/local \
      -DENABLE_TESTS=OFF \
      -DENABLE_EXAMPLES=OFF \
    && cmake --build /tmp/mongo-c-driver/build --parallel \
    && cmake --install /tmp/mongo-c-driver/build

RUN curl -fsSL "https://github.com/mongodb/mongo-cxx-driver/archive/refs/tags/r${MONGO_CXX_DRIVER_VERSION}.tar.gz" \
    -o /tmp/mongo-cxx-driver.tar.gz \
    && mkdir -p /tmp/mongo-cxx-driver \
    && tar -xzf /tmp/mongo-cxx-driver.tar.gz --strip-components=1 -C /tmp/mongo-cxx-driver \
    && cmake -S /tmp/mongo-cxx-driver -B /tmp/mongo-cxx-driver/build \
      -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_INSTALL_PREFIX=/usr/local \
      -DBUILD_VERSION=${MONGO_CXX_DRIVER_VERSION} \
      -DCMAKE_CXX_STANDARD=17 \
      -DENABLE_TESTS=OFF \
    && cmake --build /tmp/mongo-cxx-driver/build --parallel \
    && cmake --install /tmp/mongo-cxx-driver/build

WORKDIR /src
COPY backend ./backend
RUN ldconfig && cmake -S /src/backend -B /src/backend/build \
      -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_PREFIX_PATH=/usr/local \
    && cmake --build /src/backend/build --config Release --parallel \
    && ctest --test-dir /src/backend/build --output-on-failure

# Runtime image
FROM node:22-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libssl3 libsasl2-2 libcurl4 zlib1g \
    && rm -rf /var/lib/apt/lists/*

COPY --from=cpp-builder /usr/local/lib /usr/local/lib
RUN ldconfig

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.ts ./server.ts
COPY --from=frontend /app/dist ./dist
COPY backend ./backend
COPY --from=cpp-builder /src/backend/build/railconnect_server ./backend/build/railconnect_server

ENV NODE_ENV=production
ENV CPP_PORT=5000
ENV RAILCONNECT_ENABLE_CROW=OFF
ENV RAILCONNECT_PRECOMPILED=1
EXPOSE 10000

CMD ["npm", "start"]

