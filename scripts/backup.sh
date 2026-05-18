#!/bin/bash
#
# yuleCommunity Enterprise Backup Script
# 企业版数据备份脚本
#

set -e

# 配置
PROJECT_NAME="yulecommunity-enterprise"
BACKUP_DIR="/opt/backups/${PROJECT_NAME}"
RETENTION_DAYS=30
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

# 颜色
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

# 输出函数
log_info() { echo -e "${BLUE}[INFO]${NC} $1"; }
log_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
log_warning() { echo -e "${YELLOW}[WARNING]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

# 创建备份目录
mkdir -p ${BACKUP_DIR}/{daily,weekly,monthly}

# 备份 MongoDB
backup_mongodb() {
    log_info "备份 MongoDB 数据..."
    
    BACKUP_FILE="${BACKUP_DIR}/mongodb_${TIMESTAMP}.gz"
    
    # 检查 MongoDB 容器是否运行
    if docker ps | grep -q "yulecommunity-mongo"; then
        docker exec yulecommunity-mongo mongodump --archive --gzip --db yulecommunity > "${BACKUP_FILE}"
        log_success "MongoDB 备份完成: ${BACKUP_FILE}"
    else
        log_warning "MongoDB 容器未运行，跳过数据库备份"
    fi
}

# 备份 Redis
backup_redis() {
    log_info "备份 Redis 数据..."
    
    BACKUP_FILE="${BACKUP_DIR}/redis_${TIMESTAMP}.rdb"
    
    if docker ps | grep -q "yulecommunity-redis"; then
        # 触发 Redis 持久化
        docker exec yulecommunity-redis redis-cli BGSAVE
        sleep 2
        
        # 复制 RDB 文件
        docker cp yulecommunity-redis:/data/dump.rdb "${BACKUP_FILE}"
        log_success "Redis 备份完成: ${BACKUP_FILE}"
    else
        log_warning "Redis 容器未运行，跳过 Redis 备份"
    fi
}

# 备份配置文件
backup_configs() {
    log_info "备份配置文件..."
    
    BACKUP_FILE="${BACKUP_DIR}/configs_${TIMESTAMP}.tar.gz"
    
    # 收集配置文件
    tar -czf "${BACKUP_FILE}" \
        -C /opt/${PROJECT_NAME} \
        .env \
        config/ \
        enterprise/nginx.conf \
        2>/dev/null || true
    
    log_success "配置文件备份完成: ${BACKUP_FILE}"
}

# 备份上传文件
backup_uploads() {
    log_info "备份上传文件..."
    
    UPLOADS_DIR="/opt/${PROJECT_NAME}/uploads"
    if [ -d "$UPLOADS_DIR" ] && [ "$(ls -A $UPLOADS_DIR)" ]; then
        BACKUP_FILE="${BACKUP_DIR}/uploads_${TIMESTAMP}.tar.gz"
        tar -czf "${BACKUP_FILE}" -C /opt/${PROJECT_NAME} uploads/
        log_success "上传文件备份完成: ${BACKUP_FILE}"
    else
        log_warning "没有上传文件需要备份"
    fi
}

# 创建完整备份
backup_full() {
    log_info "创建完整备份..."
    
    BACKUP_NAME="full_backup_${TIMESTAMP}"
    BACKUP_PATH="${BACKUP_DIR}/${BACKUP_NAME}"
    mkdir -p "${BACKUP_PATH}"
    
    # 执行各项备份
    backup_mongodb
    backup_redis
    backup_configs
    backup_uploads
    
    # 创建备份清单
    cat > "${BACKUP_PATH}/manifest.json" <<EOF
{
    "version": "1.0",
    "timestamp": "${TIMESTAMP}",
    "type": "full",
    "components": [
        "mongodb",
        "redis",
        "configs",
        "uploads"
    ],
    "backup_dir": "${BACKUP_DIR}"
}
EOF
    
    # 压缩完整备份
    tar -czf "${BACKUP_DIR}/${BACKUP_NAME}.tar.gz" -C "${BACKUP_DIR}" "${BACKUP_NAME}"
    rm -rf "${BACKUP_PATH}"
    
    log_success "完整备份创建成功: ${BACKUP_DIR}/${BACKUP_NAME}.tar.gz"
}

# 清理旧备份
cleanup_old_backups() {
    log_info "清理${RETENTION_DAYS}天前的旧备份..."
    
    find ${BACKUP_DIR} -name "*.tar.gz" -mtime +${RETENTION_DAYS} -delete
    find ${BACKUP_DIR} -name "*.gz" -mtime +${RETENTION_DAYS} -delete
    find ${BACKUP_DIR} -name "*.rdb" -mtime +${RETENTION_DAYS} -delete
    
    log_success "旧备份清理完成"
}

# 上传到远程存储
upload_to_remote() {
    local remote_url=$1
    
    if [ -z "$remote_url" ]; then
        log_warning "未配置远程备份地址，跳过上传"
        return
    fi
    
    log_info "上传备份到远程存储..."
    
    # 支持 S3 或 SFTP
    if [[ "$remote_url" == s3://* ]]; then
        aws s3 cp "${BACKUP_DIR}/full_backup_${TIMESTAMP}.tar.gz" "${remote_url}/" || {
            log_error "S3 上传失败"
            return 1
        }
    elif [[ "$remote_url" == sftp://* ]]; then
        scp "${BACKUP_DIR}/full_backup_${TIMESTAMP}.tar.gz" "${remote_url}/" || {
            log_error "SFTP 上传失败"
            return 1
        }
    fi
    
    log_success "备份上传成功"
}

# 显示备份状态
show_backup_status() {
    echo ""
    echo "当前备份状态:"
    echo "================================"
    
    echo "备份目录大小:"
    du -sh ${BACKUP_DIR} 2>/dev/null || echo "0B"
    
    echo ""
    echo "最近的备份:"
    ls -lh ${BACKUP_DIR}/*.tar.gz 2>/dev/null | tail -5 || echo "暂无备份文件"
    
    echo ""
    echo "备份数量统计:"
    echo "MongoDB 备份: $(ls -1 ${BACKUP_DIR}/mongodb_*.gz 2>/dev/null | wc -l)"
    echo "Redis 备份: $(ls -1 ${BACKUP_DIR}/redis_*.rdb 2>/dev/null | wc -l)"
    echo "配置备份: $(ls -1 ${BACKUP_DIR}/configs_*.tar.gz 2>/dev/null | wc -l)"
    echo "完整备份: $(ls -1 ${BACKUP_DIR}/full_backup_*.tar.gz 2>/dev/null | wc -l)"
}

# 主逻辑
case "${1:-full}" in
    mongodb)
        backup_mongodb
        ;;
    redis)
        backup_redis
        ;;
    configs)
        backup_configs
        ;;
    uploads)
        backup_uploads
        ;;
    full)
        backup_full
        cleanup_old_backups
        if [ -n "$2" ]; then
            upload_to_remote "$2"
        fi
        ;;
    status)
        show_backup_status
        ;;
    cleanup)
        cleanup_old_backups
        ;;
    *)
        echo "yuleCommunity Enterprise 备份脚本"
        echo ""
        echo "用法: $0 [命令] [remote_url]"
        echo ""
        echo "命令:"
        echo "  full [remote_url]  执行完整备份（并可选上传到远程）"
        echo "  mongodb            仅备份 MongoDB"
        echo "  redis              仅备份 Redis"
        echo "  configs            仅备份配置文件"
        echo "  uploads            仅备份上传文件"
        echo "  status             显示备份状态"
        echo "  cleanup            清理旧备份"
        echo ""
        exit 1
        ;;
esac
