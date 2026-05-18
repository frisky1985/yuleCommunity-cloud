#!/bin/bash
#
# yuleCommunity Enterprise Deployment Script
# 企业版部署脚本
#

set -e

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# 配置
PROJECT_NAME="yulecommunity-enterprise"
DEPLOY_DIR="/opt/${PROJECT_NAME}"
BACKUP_DIR="/opt/backups/${PROJECT_NAME}"
LOG_DIR="/var/log/${PROJECT_NAME}"

# 输出函数
log_info() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

log_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

log_warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# 检查依赖
check_dependencies() {
    log_info "检查依赖项..."
    
    command -v docker >/dev/null 2>&1 || { log_error "需要 Docker 但未安装. 请先安装 Docker."; exit 1; }
    command -v docker-compose >/dev/null 2>&1 || { log_error "需要 Docker Compose 但未安装. 请先安装 Docker Compose."; exit 1; }
    
    log_success "依赖项检查通过"
}

# 检查环境变量
check_env() {
    log_info "检查环境变量..."
    
    if [ ! -f ".env" ]; then
        log_warning "未找到 .env 文件，使用默认配置"
        cp .env.example .env 2>/dev/null || true
    fi
    
    # 检查必需变量
    required_vars=("JWT_SECRET" "MONGODB_URI" "REDIS_URL")
    for var in "${required_vars[@]}"; do
        if [ -z "${!var}" ]; then
            log_warning "环境变量 ${var} 未设置"
        fi
    done
    
    log_success "环境变量检查完成"
}

# 创建必要目录
create_directories() {
    log_info "创建必要目录..."
    
    mkdir -p ${DEPLOY_DIR}
    mkdir -p ${BACKUP_DIR}
    mkdir -p ${LOG_DIR}
    mkdir -p ${DEPLOY_DIR}/data/mongodb
    mkdir -p ${DEPLOY_DIR}/data/redis
    mkdir -p ${DEPLOY_DIR}/uploads
    mkdir -p ${DEPLOY_DIR}/logs
    
    log_success "目录创建完成"
}

# 备份数据
backup_data() {
    log_info "备份数据..."
    
    BACKUP_FILE="${BACKUP_DIR}/backup_$(date +%Y%m%d_%H%M%S).tar.gz"
    mkdir -p ${BACKUP_DIR}
    
    if [ -d "${DEPLOY_DIR}/data" ]; then
        tar -czf ${BACKUP_FILE} -C ${DEPLOY_DIR} data/ 2>/dev/null || true
        log_success "数据已备份到: ${BACKUP_FILE}"
    else
        log_warning "没有现有数据需要备份"
    fi
}

# 部署应用
deploy_app() {
    log_info "开始部署应用..."
    
    # 停止现有容器
    log_info "停止现有容器..."
    docker-compose -f enterprise/docker-compose.yml down 2>/dev/null || true
    
    # 构建并启动
    log_info "构建并启动容器..."
    docker-compose -f enterprise/docker-compose.yml build --no-cache
    docker-compose -f enterprise/docker-compose.yml up -d
    
    # 等待服务启动
    log_info "等待服务启动..."
    sleep 10
    
    # 检查健康状态
    check_health
    
    log_success "应用部署成功!"
}

# 检查健康状态
check_health() {
    log_info "检查服务健康状态..."
    
    max_attempts=30
    attempt=1
    
    while [ $attempt -le $max_attempts ]; do
        if curl -sf http://localhost:3000/health >/dev/null 2>&1; then
            log_success "服务已正常启动"
            return 0
        fi
        
        log_info "等待服务启动... (${attempt}/${max_attempts})"
        sleep 2
        attempt=$((attempt + 1))
    done
    
    log_error "服务启动超时，请检查日志: docker-compose logs"
    return 1
}

# 滚动更新
rolling_update() {
    log_info "开始滚动更新..."
    
    # 备份数据
    backup_data
    
    # 逐个更新应用容器
    docker-compose -f enterprise/docker-compose.yml up -d --no-deps --build app
    
    # 等待新容器启动
    sleep 10
    check_health
    
    log_success "滚动更新完成"
}

# 恢复数据
restore_backup() {
    local backup_file=$1
    
    if [ -z "$backup_file" ]; then
        log_error "请指定要恢复的备份文件"
        exit 1
    fi
    
    if [ ! -f "$backup_file" ]; then
        log_error "备份文件不存在: $backup_file"
        exit 1
    fi
    
    log_warning "即将恢复数据，当前数据将被覆盖"
    read -p "确认继续? (y/N) " -n 1 -r
    echo
    
    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        log_info "已取消恢复操作"
        exit 0
    fi
    
    # 停止服务
    docker-compose -f enterprise/docker-compose.yml down
    
    # 清空现有数据
    rm -rf ${DEPLOY_DIR}/data/*
    
    # 解压备份
    tar -xzf "$backup_file" -C ${DEPLOY_DIR}
    
    # 重新启动
    docker-compose -f enterprise/docker-compose.yml up -d
    
    log_success "数据恢复成功"
}

# 显示状态
show_status() {
    log_info "当前部署状态:"
    
    echo ""
    echo "容器状态:"
    docker-compose -f enterprise/docker-compose.yml ps
    
    echo ""
    echo "资源使用:"
    docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.NetIO}}" $(docker-compose -f enterprise/docker-compose.yml ps -q) 2>/dev/null || echo "暂无运行中的容器"
}

# 显示帮助
show_help() {
    echo "yuleCommunity Enterprise 部署脚本"
    echo ""
    echo "用法: $0 [命令]"
    echo ""
    echo "命令:"
    echo "  deploy          执行完整部署"
    echo "  update          滚动更新"
    echo "  backup          备份数据"
    echo "  restore <file>  从备份文件恢复"
    echo "  status          显示状态"
    echo "  logs            查看日志"
    echo "  stop            停止服务"
    echo "  start           启动服务"
    echo "  restart         重启服务"
    echo "  help            显示此帮助"
    echo ""
}

# 主逻辑
case "${1:-deploy}" in
    deploy)
        check_dependencies
        check_env
        create_directories
        backup_data
        deploy_app
        ;;
    update)
        check_dependencies
        rolling_update
        ;;
    backup)
        backup_data
        ;;
    restore)
        restore_backup "$2"
        ;;
    status)
        show_status
        ;;
    logs)
        docker-compose -f enterprise/docker-compose.yml logs -f
        ;;
    stop)
        docker-compose -f enterprise/docker-compose.yml down
        ;;
    start)
        docker-compose -f enterprise/docker-compose.yml up -d
        ;;
    restart)
        docker-compose -f enterprise/docker-compose.yml restart
        ;;
    help|--help|-h)
        show_help
        ;;
    *)
        log_error "未知命令: $1"
        show_help
        exit 1
        ;;
esac
