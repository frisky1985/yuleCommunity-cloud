#!/bin/bash
#
# yuleCommunity Enterprise Installation Script
# 企业版安装脚本
#

set -e

# 版本号
VERSION="1.0.0"
INSTALL_DIR="/opt/yulecommunity-enterprise"

# 颜色
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

# 输出函数
log_info() { echo -e "${BLUE}[INFO]${NC} $1"; }
log_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
log_warning() { echo -e "${YELLOW}[WARNING]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }
log_step() { echo -e "${CYAN}==>${NC} $1"; }

# 打印欢迎信息
print_welcome() {
    clear
    echo ""
    echo -e "${CYAN}"
    echo "╔═══════════════════════════════════════════════════════════════════════╗"
    echo "║                                                          ║"
    echo "║     ╭─────────────────────────────────────────────╮      ║"
    echo "║       YuleCommunity Enterprise Edition v${VERSION}       ║"
    echo "║     ╰─────────────────────────────────────────────╯      ║"
    echo "║                                                          ║"
    echo "╚═══════════════════════════════════════════════════════════════════════╝"
    echo -e "${NC}"
    echo ""
}

# 检查系统要求
check_system_requirements() {
    log_step "检查系统要求"
    
    # 检查操作系统
    if [[ "$OSTYPE" == "linux-gnu"* ]]; then
        OS="linux"
    elif [[ "$OSTYPE" == "darwin"* ]]; then
        OS="macos"
    else
        log_error "不支持的操作系统: $OSTYPE"
        exit 1
    fi
    
    # 检查内存
    TOTAL_MEM=$(free -m 2>/dev/null | awk '/^Mem:/{print $2}' || echo "0")
    if [ "$TOTAL_MEM" -lt 2048 ]; then
        log_warning "建议至少 2GB 内存，当前仅有 ${TOTAL_MEM}MB"
    fi
    
    # 检查磁盘空间
    DISK_SPACE=$(df -m . 2>/dev/null | tail -1 | awk '{print $4}')
    if [ "$DISK_SPACE" -lt 10240 ]; then
        log_warning "建议至少 10GB 可用磁盘空间"
    fi
    
    log_success "系统检查通过"
}

# 检查并安装 Docker
check_and_install_docker() {
    log_step "检查 Docker 安装"
    
    if command -v docker &> /dev/null; then
        DOCKER_VERSION=$(docker --version)
        log_success "Docker 已安装: ${DOCKER_VERSION}"
    else
        log_info "正在安装 Docker..."
        
        if [ "$OS" == "linux" ]; then
            curl -fsSL https://get.docker.com -o get-docker.sh
            sh get-docker.sh
            rm get-docker.sh
            systemctl enable docker
            systemctl start docker
            usermod -aG docker $USER
        elif [ "$OS" == "macos" ]; then
            log_error "请手动安装 Docker Desktop for Mac"
            exit 1
        fi
        
        log_success "Docker 安装完成"
    fi
    
    # 检查 Docker Compose
    if command -v docker-compose &> /dev/null; then
        COMPOSE_VERSION=$(docker-compose --version)
        log_success "Docker Compose 已安装: ${COMPOSE_VERSION}"
    else
        log_info "正在安装 Docker Compose..."
        curl -L "https://github.com/docker/compose/releases/latest/download/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
        chmod +x /usr/local/bin/docker-compose
        log_success "Docker Compose 安装完成"
    fi
}

# 创建安装目录
create_install_directory() {
    log_step "创建安装目录"
    
    if [ -d "$INSTALL_DIR" ]; then
        log_warning "安装目录已存在: $INSTALL_DIR"
        read -p "是否覆盖? (y/N) " -n 1 -r
        echo
        if [[ ! $REPLY =~ ^[Yy]$ ]]; then
            log_error "安装已取消"
            exit 1
        fi
    fi
    
    mkdir -p "$INSTALL_DIR"
    mkdir -p "$INSTALL_DIR/data"
    mkdir -p "$INSTALL_DIR/logs"
    mkdir -p "$INSTALL_DIR/backups"
    
    log_success "安装目录创建完成: $INSTALL_DIR"
}

# 配置环境变量
configure_environment() {
    log_step "配置环境"
    
    cd "$INSTALL_DIR"
    
    # 生成 JWT 秘钥
    JWT_SECRET=$(openssl rand -hex 32)
    
    cat > .env <<EOF
# yuleCommunity Enterprise 环境配置
NODE_ENV=production
PORT=3000

# 安全配置
JWT_SECRET=${JWT_SECRET}

# 数据库配置
MONGODB_URI=mongodb://mongo:27017/yulecommunity
REDIS_URL=redis://redis:6379

# 企业版配置
ENTERPRISE_EDITION=true
ENTERPRISE_MAX_USERS=1000
ENTERPRISE_MAX_ORGS=10
ENTERPRISE_MAX_TEAMS=100
ENTERPRISE_MAX_PROJECTS=500

# LDAP 配置（可选）
# LDAP_URL=ldap://ldap.example.com:389
# LDAP_BIND_DN=cn=admin,dc=example,dc=com
# LDAP_BIND_PASSWORD=

# 邮件配置（可选）
# SMTP_HOST=
# SMTP_PORT=587
# SMTP_USER=
# SMTP_PASS=

# 日志级别
LOG_LEVEL=info
AUDIT_LOG_LEVEL=info
AUDIT_RETENTION_DAYS=365
EOF
    
    log_success "环境配置完成"
}

# 创建 Docker Compose 配置
create_docker_compose() {
    log_step "创建 Docker Compose 配置"
    
    cat > docker-compose.yml <<'EOF'
version: '3.8'

services:
  app:
    build:
      context: .
      dockerfile: Dockerfile
    container_name: yulecommunity-app
    restart: always
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=production
    env_file:
      - .env
    depends_on:
      - mongo
      - redis
    volumes:
      - ./uploads:/app/uploads
      - ./logs:/app/logs
    networks:
      - yulecommunity-network

  mongo:
    image: mongo:6
    container_name: yulecommunity-mongo
    restart: always
    volumes:
      - ./data/mongodb:/data/db
      - ./backups:/backups
    environment:
      MONGO_INITDB_DATABASE: yulecommunity
    networks:
      - yulecommunity-network

  redis:
    image: redis:7-alpine
    container_name: yulecommunity-redis
    restart: always
    volumes:
      - ./data/redis:/data
    command: redis-server --appendonly yes
    networks:
      - yulecommunity-network

  nginx:
    image: nginx:alpine
    container_name: yulecommunity-nginx
    restart: always
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./nginx.conf:/etc/nginx/nginx.conf:ro
      - ./ssl:/etc/nginx/ssl:ro
    depends_on:
      - app
    networks:
      - yulecommunity-network

networks:
  yulecommunity-network:
    driver: bridge
EOF
    
    log_success "Docker Compose 配置创建完成"
}

# 创建 Dockerfile
create_dockerfile() {
    log_step "创建 Dockerfile"
    
    cat > Dockerfile <<'EOF'
FROM node:18-alpine

WORKDIR /app

# 安装依赖
COPY package*.json ./
RUN npm ci --only=production

# 复制应用代码
COPY . .

# 创建必要目录
RUN mkdir -p uploads logs

# 暴露端口
EXPOSE 3000

# 健康检查
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/health || exit 1

# 启动命令
CMD ["node", "server.js"]
EOF
    
    log_success "Dockerfile 创建完成"
}

# 启动服务
start_services() {
    log_step "启动服务"
    
    cd "$INSTALL_DIR"
    
    docker-compose up -d
    
    log_info "等待服务启动..."
    sleep 15
    
    # 检查健康状态
    max_attempts=30
    attempt=1
    
    while [ $attempt -le $max_attempts ]; do
        if curl -sf http://localhost:3000/health >/dev/null 2>&1; then
            log_success "所有服务已成功启动!"
            return 0
        fi
        
        log_info "等待服务启动... (${attempt}/${max_attempts})"
        sleep 2
        attempt=$((attempt + 1))
    done
    
    log_warning "服务启动可能需要更多时间，请检查日志: docker-compose logs"
}

# 显示完成信息
show_completion() {
    IP_ADDRESS=$(hostname -I | awk '{print $1}')
    
    echo ""
    echo -e "${GREEN}"
    echo "╔═══════════════════════════════════════════════════════════════════════╗"
    echo "║                                                          ║"
    echo "║              安装完成！感谢使用 YuleCommunity               ║"
    echo "║                                                          ║"
    echo "╚═══════════════════════════════════════════════════════════════════════╝"
    echo -e "${NC}"
    echo ""
    echo -e "${CYAN}访问地址:${NC}"
    echo "  Web 界面: http://${IP_ADDRESS}:3000"
    echo "  API 地址: http://${IP_ADDRESS}:3000/api"
    echo ""
    echo -e "${CYAN}管理命令:${NC}"
    echo "  查看日志:    docker-compose logs -f"
    echo "  停止服务:    docker-compose down"
    echo "  重启服务:    docker-compose restart"
    echo "  更新应用:    ./scripts/deploy.sh update"
    echo "  备份数据:    ./scripts/backup.sh"
    echo ""
    echo -e "${CYAN}安装目录:${NC} $INSTALL_DIR"
    echo ""
    echo -e "${YELLOW}提示:${NC}"
    echo "  1. 首次使用请访问 http://${IP_ADDRESS}:3000/setup 初始化管理员账号"
    echo "  2. 建议配置 SSL 证书以启用 HTTPS"
    echo "  3. 请定期执行备份脚本保护数据安全"
    echo ""
}

# 主函数
main() {
    print_welcome
    
    # 检查是否以 root 运行
    if [ "$EUID" -ne 0 ]; then
        log_error "请使用 sudo 或以 root 用户运行此脚本"
        exit 1
    fi
    
    check_system_requirements
    check_and_install_docker
    create_install_directory
    
    # 复制当前目录的文件到安装目录
    if [ -d "$(dirname "$0")/../" ]; then
        cp -r "$(dirname "$0")/../"* "$INSTALL_DIR/"
    fi
    
    configure_environment
    create_docker_compose
    create_dockerfile
    start_services
    show_completion
}

# 运行主函数
main "$@"
