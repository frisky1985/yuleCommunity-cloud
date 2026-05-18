# yuleCommunity Cloud Build Environment
# 支持多种编译器的构建镜像

FROM ubuntu:22.04

# 避免交互式配置
ENV DEBIAN_FRONTEND=noninteractive

# 安装基础依赖
RUN apt-get update && apt-get install -y \
    build-essential \
    cmake \
    make \
    git \
    wget \
    curl \
    python3 \
    python3-pip \
    libxml2-dev \
    libxslt1-dev \
    zlib1g-dev \
    lib32z1 \
    lib32ncurses5 \
    libc6-i386 \
    libstdc++6 \
    libc6-dev \
    binutils \
    file \
    xz-utils \
    unzip \
    ccache \
    && rm -rf /var/lib/apt/lists/*

# 安装 ARM GCC 工具链（默认安装）
ENV GCC_ARM_VERSION=11.3.rel1
ENV GCC_ARM_PATH=/opt/gcc-arm-none-eabi

RUN mkdir -p ${GCC_ARM_PATH} \
    && cd /tmp \
    && wget -q https://developer.arm.com/-/media/Files/downloads/gnu/${GCC_ARM_VERSION}/binrel/arm-gnu-toolchain-${GCC_ARM_VERSION}-x86_64-arm-none-eabi.tar.xz \
    && tar -xf arm-gnu-toolchain-${GCC_ARM_VERSION}-x86_64-arm-none-eabi.tar.xz -C ${GCC_ARM_PATH} --strip-components=1 \
    && rm arm-gnu-toolchain-${GCC_ARM_VERSION}-x86_64-arm-none-eabi.tar.xz

ENV PATH="${GCC_ARM_PATH}/bin:${PATH}"

# 验证 GCC ARM 安装
RUN arm-none-eabi-gcc --version

# 安装 Python 依赖
RUN pip3 install --no-cache-dir \
    lxml \
    pyyaml \
    jinja2 \
    colorama

# 创建工作目录
WORKDIR /workspace

# 创建必要的目录结构
RUN mkdir -p /workspace/src \
    /workspace/config \
    /workspace/output \
    /workspace/scripts \
    /workspace/.ccache

# 复制构建脚本
COPY scripts/ /workspace/scripts/
RUN chmod +x /workspace/scripts/*.sh

# 配置 ccache
ENV CCACHE_DIR=/workspace/.ccache
ENV CCACHE_MAXSIZE=1G
RUN ccache --max-size=1G

# 设置容器元数据
LABEL maintainer="yuleCommunity <support@yulecommunity.com>" \
      description="yuleCommunity Cloud Build Environment" \
      version="1.0.0" \
      compiler="gcc-arm"

# 健康检查
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD arm-none-eabi-gcc --version || exit 1

# 默认命令
CMD ["/bin/bash"]