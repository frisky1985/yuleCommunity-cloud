# yuleCommunity Cloud Build Service

为 yuleCommunity AutoSAR 开源模块社区提供的云端构建服务平台，支持用户上传 yuleASR 配置文件并获取编译结果。

## 功能特性

- **多编译器支持**: GCC ARM, IAR, Green Hills
- **多平台支持**: NXP i.MX8, NXP S32K, Infineon TC3xx, Renesas RH850
- **Docker 容器化构建**: 隔离的构建环境，确保一致性
- **Redis 任务队列**: 可靠的任务调度和执行
- **WebSocket 实时日志**: 构建过程实时可见
- **构建产物管理**: 自动生成下载链接和统计信息

## 技术栈

- **后端**: Node.js 18+ + Express
- **数据库**: MongoDB 7.0+
- **缓存/队列**: Redis 7+
- **容器化**: Docker + Docker Compose
- **实时通信**: WebSocket

## 快速开始

### 1. 安装依赖

```bash
# 复制环境配置
cp .env.example .env
# 编辑 .env 文件填充配置

# 安装 Node.js 依赖
npm install
```

### 2. 本地开发运行

```bash
# 启动 MongoDB 和 Redis (如果使用 Docker)
docker-compose up -d mongo redis

# 启动开发服务
npm run dev
```

### 3. Docker 部署

```bash
# 启动所有服务
docker-compose up -d

# 查看日志
docker-compose logs -f yulecloud
```

## API 接口

### 配置文件上传

```bash
POST /api/upload/config
Content-Type: multipart/form-data

files: <配置文件>
userId: <用户ID>
projectName: <项目名称>
```

### 创建构建任务

```bash
POST /api/build/jobs
Content-Type: application/json

{
  "userId": "user123",
  "projectName": "MyProject",
  "compiler": "gcc-arm",
  "targetPlatform": "S32K",
  "configFiles": [...]
}
```

### 查询构建状态

```bash
GET /api/build/jobs/:jobId
```

### 获取构建日志

```bash
GET /api/build/jobs/:jobId/logs
```

### 下载构建产物

```bash
GET /api/build/jobs/:jobId/download
```

### WebSocket 实时日志

```javascript
const ws = new WebSocket('ws://localhost:3000/ws?jobId=<jobId>');

ws.onmessage = (event) => {
  const data = JSON.parse(event.data);
  console.log('Build progress:', data);
};
```

## 项目结构

```
yuleCommunity-cloud/
├── server.js              # Express 服务器入口
├── package.json           # 依赖配置
├── config/                # 配置文件
│   ├── database.js        # MongoDB 配置
│   └── redis.js           # Redis 配置
├── routes/                # API 路由
│   ├── build.js           # 构建相关 API
│   ├── upload.js          # 文件上传 API
│   └── jobs.js            # 构建任务 API
├── services/              # 业务逻辑
│   ├── buildService.js    # 构建逻辑
│   ├── dockerService.js   # Docker 容器管理
│   └── queueService.js    # 任务队列
├── models/                # 数据模型
│   ├── BuildJob.js        # 构建任务模型
│   └── UserConfig.js      # 用户配置模型
└── docker/                # Docker 相关
    ├── Dockerfile         # 构建镜像
    ├── docker-compose.yml # 容器编排
    └── scripts/           # 构建脚本
```

## 支持的编译器

| 编译器 | 版本 | 状态 |
|--------|------|------|
| GCC ARM | 11.3.1 | ✅ 已支持 |
| IAR | 9.30 | 🔜 计划中 |
| Green Hills | 2023.1 | 🔜 计划中 |

## 支持的目标平台

| 平台 | 厂商 | 架构 |
|------|------|------|
| NXP i.MX8 | NXP | ARM Cortex-A72/A53 |
| NXP S32K | NXP | ARM Cortex-M4/M7 |
| Infineon TC3xx | Infineon | TriCore |
| Renesas RH850 | Renesas | V850 |

## 许可证

MIT License

## 联系我们

- 邮箱: support@yulecommunity.com
- 社区: https://yulecommunity.com
