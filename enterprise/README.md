# YuleCommunity Enterprise Edition

企业版部署文档 - 面向企业用户的私有化部署方案

## 功能特性

- 🔐 **LDAP/AD 集成** - 支持企业 LDAP 和 Active Directory 认证
- 🔗 **SSO 单点登录** - 支持 SAML 2.0、OAuth 2.0、OpenID Connect
- 📋 **RBAC 权限控制** - 细粒度的角色权限管理
- 📝 **审计日志** - 完整的操作日志记录与查询
- 📝 **授权管理** - License 验证与功能限制
- 🏢 **多租户支持** - 组织隔离与团队管理

## 系统要求

- **OS**: Linux (Ubuntu 20.04+ / CentOS 8+ / Debian 11+)
- **CPU**: 2核以上
- **内存**: 4GB+
- **磁盘**: 20GB+ 可用空间
- **Docker**: 20.10+
- **Docker Compose**: 2.0+

## 快速安装

### 一键安装

```bash
# 下载安装脚本
curl -fsSL https://yulecommunity.com/install-enterprise.sh | sudo bash

# 或者从本地安装
sudo ./scripts/install.sh
```

### 手动安装

```bash
# 1. 克隆代码
git clone https://github.com/your-org/yuleCommunity-cloud.git
cd yuleCommunity-cloud

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env 文件，填写必要配置

# 3. 启动服务
cd enterprise
docker-compose up -d

# 4. 验证安装
curl http://localhost:3000/health
```

## 配置详情

### 环境变量

在 `.env` 文件中配置以下变量：

```env
# 必填项
JWT_SECRET=your-secret-key-here
MONGODB_URI=mongodb://mongo:27017/yulecommunity
REDIS_URL=redis://redis:6379

# 企业版配置
ENTERPRISE_EDITION=true
ENTERPRISE_MAX_USERS=1000
ENTERPRISE_MAX_ORGS=10
ENTERPRISE_MAX_TEAMS=100

# LDAP 配置（可选）
LDAP_URL=ldap://ldap.example.com:389
LDAP_BIND_DN=cn=admin,dc=example,dc=com
LDAP_BIND_PASSWORD=password

# 邮件配置（可选）
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=noreply@example.com
SMTP_PASS=password
```

### LDAP 集成配置

编辑 `config/ldap.js` 或通过环境变量配置 LDAP：

```javascript
// 示例配置
LDAP_URL=ldap://company-ldap:389
LDAP_BIND_DN=cn=admin,dc=company,dc=com
LDAP_SEARCH_BASE=ou=users,dc=company,dc=com
LDAP_ADMIN_GROUPS=cn=admins,ou=groups,dc=company,dc=com
```

### SSL 证书配置

将 SSL 证书放置在 `enterprise/ssl/` 目录：

```bash
mkdir -p enterprise/ssl
cp your-cert.pem enterprise/ssl/cert.pem
cp your-key.pem enterprise/ssl/key.pem
```

或使用 Let's Encrypt：

```bash
# 安装 certbot
sudo apt-get install certbot

# 申请证书
sudo certbot certonly --standalone -d your-domain.com

# 复制证书
sudo cp /etc/letsencrypt/live/your-domain.com/fullchain.pem enterprise/ssl/cert.pem
sudo cp /etc/letsencrypt/live/your-domain.com/privkey.pem enterprise/ssl/key.pem
```

## 运维管理

### 常用命令

```bash
# 查看服务状态
docker-compose ps

# 查看日志
docker-compose logs -f app
docker-compose logs -f mongo
docker-compose logs -f nginx

# 重启服务
docker-compose restart app

# 更新应用
docker-compose pull
docker-compose up -d

# 执行数据库迁移
docker-compose exec app npm run migrate
```

### 数据备份与恢复

```bash
# 执行备份
./scripts/backup.sh full

# 恢复数据
./scripts/backup.sh restore /opt/backups/full_backup_20240101_000000.tar.gz
```

### 监控

健康检查端点：

- `GET /health` - 应用健康状态
- `GET /api/admin/stats` - 统计信息（需认证）

## 故障排除

### 常见问题

1. **服务无法启动**
   - 检查环境变量配置
   - 查看日志: `docker-compose logs app`
   - 确保端口未被占用

2. **数据库连接失败**
   - 确认 MongoDB 容器运行正常
   - 检查连接字符串配置
   - 验证网络连接

3. **LDAP 认证失败**
   - 验证 LDAP 服务器连接
   - 检查绑定 DN 和凭证
   - 确认搜索基础配置正确

4. **SSL 证书错误**
   - 确认证书文件路径正确
   - 检查证书和密钥匹配
   - 验证证书有效期

## 安全建议

1. 及时更新系统补丁
2. 定期备份数据
3. 使用强密码策略
4. 启用防火墙
5. 配置 SSL/TLS 加密
6. 定期审查审计日志

## 支持

- 文档: https://docs.yulecommunity.com
- 支持邮箱: support@yulecommunity.com
- 问题反馈: https://github.com/your-org/yuleCommunity-cloud/issues

## 版本历史

### v1.0.0
- 初始企业版发布
- LDAP/AD 集成
- SSO 单点登录
- 审计日志
- RBAC 权限控制
- 多租户支持

## License

Copyright © 2024 YuleCommunity. All rights reserved.

---

**Enterprise Edition** - 专为企业用户打造的私有化解决方案
