#!/bin/bash
# yuleCommunity 构建脚本
# 通用的构建入口脚本

set -e

# 默认值
COMPILER=${COMPILER:-gcc-arm}
TARGET=${TARGET:-S32K}
BUILD_TYPE=${BUILD_TYPE:-debug}
WORKSPACE=${WORKSPACE:-/workspace}
OUTPUT_DIR=${WORKSPACE}/output

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# 日志函数
log_info() {
    echo -e "${GREEN}[INFO]${NC} $1"
}

log_warn() {
    echo -e "${YELLOW}[WARN]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# 显示帮助信息
show_help() {
    cat << EOF
Usage: $(basename $0) [OPTIONS]

yuleCommunity 构建脚本

Options:
    -c, --compiler    编译器类型 (gcc-arm|iar|green-hills)
    -t, --target      目标平台 (S32K|i.MX8|TC3xx|RH850)
    -b, --build-type  构建类型 (debug|release|production)
    -w, --workspace   工作目录
    -h, --help        显示此帮助信息

Environment Variables:
    COMPILER          默认编译器
    TARGET            默认目标平台
    BUILD_TYPE        默认构建类型
    WORKSPACE         默认工作目录

Examples:
    $(basename $0) -c gcc-arm -t S32K -b release
    $(basename $0) --compiler iar --target TC3xx
EOF
}

# 解析命令行参数
while [[ $# -gt 0 ]]; do
    case $1 in
        -c|--compiler)
            COMPILER="$2"
            shift 2
            ;;
        -t|--target)
            TARGET="$2"
            shift 2
            ;;
        -b|--build-type)
            BUILD_TYPE="$2"
            shift 2
            ;;
        -w|--workspace)
            WORKSPACE="$2"
            shift 2
            ;;
        -h|--help)
            show_help
            exit 0
            ;;
        *)
            log_error "未知选项: $1"
            show_help
            exit 1
            ;;
    esac
done

# 设置输出目录
OUTPUT_DIR="${WORKSPACE}/output"

log_info "Starting yuleCommunity Build"
log_info "Compiler: ${COMPILER}"
log_info "Target: ${TARGET}"
log_info "Build Type: ${BUILD_TYPE}"
log_info "Workspace: ${WORKSPACE}"

# 检查工作目录
if [ ! -d "${WORKSPACE}" ]; then
    log_error "工作目录不存在: ${WORKSPACE}"
    exit 1
fi

cd "${WORKSPACE}"

# 创建输出目录
mkdir -p "${OUTPUT_DIR}"

# 根据编译器类型执行构建
case "${COMPILER}" in
    gcc-arm)
        log_info "Using GCC ARM toolchain"
        
        # 检查 GCC ARM 工具链
        if ! command -v arm-none-eabi-gcc &> /dev/null; then
            log_error "GCC ARM toolchain not found"
            exit 1
        fi
        
        # 设置编译器标志
        CFLAGS="-Wall"
        case "${BUILD_TYPE}" in
            debug)
                CFLAGS="${CFLAGS} -O0 -g -DDEBUG"
                ;;
            release)
                CFLAGS="${CFLAGS} -O2 -DNDEBUG"
                ;;
            production)
                CFLAGS="${CFLAGS} -O3 -DNDEBUG -flto"
                ;;
        esac
        
        # 目标平台特定标志
        case "${TARGET}" in
            S32K)
                CFLAGS="${CFLAGS} -mcpu=cortex-m4 -mthumb -mfloat-abi=hard -mfpu=fpv4-sp-d16"
                ;;
            i.MX8)
                CFLAGS="${CFLAGS} -mcpu=cortex-a72 -marm"
                ;;
            TC3xx)
                CFLAGS="${CFLAGS} -mcpu=tc161 -mtc161"
                ;;
            RH850)
                CFLAGS="${CFLAGS} -mv850e3v5"
                ;;
        esac
        
        export CFLAGS
        log_info "Compiler flags: ${CFLAGS}"
        
        # 检查 Makefile
        if [ -f "Makefile" ]; then
            log_info "Found Makefile, starting build..."
            make clean 2>/dev/null || true
            make -j$(nproc) 2>&1 | tee "${OUTPUT_DIR}/build.log"
        elif [ -f "CMakeLists.txt" ]; then
            log_info "Found CMakeLists.txt, using CMake..."
            mkdir -p build
            cd build
            cmake .. -DCMAKE_TOOLCHAIN_FILE=/workspace/scripts/toolchain-${COMPILER}.cmake
            make -j$(nproc) 2>&1 | tee "${OUTPUT_DIR}/build.log"
        else
            log_error "No Makefile or CMakeLists.txt found"
            exit 1
        fi
        ;;
        
    iar)
        log_info "Using IAR toolchain"
        log_warn "IAR 编译器需要额外授权"
        # TODO: 实现 IAR 构建逻辑
        ;;
        
    green-hills)
        log_info "Using Green Hills toolchain"
        log_warn "Green Hills 编译器需要额外授权"
        # TODO: 实现 GHS 构建逻辑
        ;;
        
    *)
        log_error "未知的编译器: ${COMPILER}"
        exit 1
        ;;
esac

# 检查构建结果
if [ $? -eq 0 ]; then
    log_info "Build completed successfully!"
    
    # 列出构建产物
    log_info "Build artifacts:"
    ls -lh "${OUTPUT_DIR}/"
    
    # 生成构建报告
    cat > "${OUTPUT_DIR}/build-report.txt" << EOF
yuleCommunity Build Report
==========================
Build Time: $(date)
Compiler: ${COMPILER}
Target: ${TARGET}
Build Type: ${BUILD_TYPE}
Status: SUCCESS

Artifacts:
$(ls -la "${OUTPUT_DIR}/")
EOF
    
    exit 0
else
    log_error "Build failed!"
    exit 1
fi