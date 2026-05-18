const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const WebSocket = require('ws');
const http = require('http');
require('dotenv').config();

const { connectDatabase } = require('./config/database');
const { connectRedis } = require('./config/redis');
const logger = require('./utils/logger');

// 路由导入
const buildRoutes = require('./routes/build');
const uploadRoutes = require('./routes/upload');
const jobRoutes = require('./routes/jobs');
const userRoutes = require('./routes/user');

// 服务导入
const { initQueueService } = require('./services/queueService');

const app = express();
const server = http.createServer(app);

// WebSocket 服务器
const wss = new WebSocket.Server({ server, path: '/ws' });

// 全局 WebSocket 客户端管理
global.wsClients = new Map();

// WebSocket 连接处理
wss.on('connection', (ws, req) => {
  const jobId = new URL(req.url, `http://${req.headers.host}`).searchParams.get('jobId');
  
  if (jobId) {
    global.wsClients.set(jobId, ws);
    logger.info(`WebSocket connected for job: ${jobId}`);
    
    ws.on('close', () => {
      global.wsClients.delete(jobId);
      logger.info(`WebSocket disconnected for job: ${jobId}`);
    });
    
    ws.on('error', (error) => {
      logger.error(`WebSocket error for job ${jobId}:`, error);
      global.wsClients.delete(jobId);
    });
  } else {
    ws.close(1008, 'Job ID required');
  }
});

// 安全中间件
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));
app.use(cors({
  origin: process.env.CORS_ORIGIN || '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(compression());

// 速率限制
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15分钟
  max: process.env.RATE_LIMIT || 100,
  message: { error: '请求过于频繁，请稍后再试' }
});
app.use(limiter);

// 请求体解析
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// 静态文件服务
app.use('/downloads', express.static(process.env.BUILD_OUTPUT_DIR || './builds'));

// 健康检查
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: 'yuleCommunity-cloud',
    version: '1.0.0'
  });
});

// API 路由
app.use('/api/upload', uploadRoutes);
app.use('/api/build', buildRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/user', userRoutes);
app.use('/api/yuleasr', require('./routes/yuleasr'));

// 错误处理中间件
app.use((err, req, res, next) => {
  logger.error('Unhandled error:', err);
  res.status(500).json({
    error: '服务器内部错误',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

// 404 处理
app.use((req, res) => {
  res.status(404).json({ error: '接口不存在' });
});

// 启动服务器
const PORT = process.env.PORT || 3000;

async function startServer() {
  try {
    // 连接数据库
    await connectDatabase();
    logger.info('Database connected successfully');
    
    // 连接 Redis
    await connectRedis();
    logger.info('Redis connected successfully');
    
    // 初始化任务队列
    await initQueueService();
    logger.info('Queue service initialized');
    
    // 启动 HTTP 服务器
    server.listen(PORT, () => {
      logger.info(`yuleCommunity Cloud Build Service running on port ${PORT}`);
      logger.info(`WebSocket server ready on ws://localhost:${PORT}/ws`);
    });
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

// 优雅关闭
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');
  server.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down gracefully');
  server.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
});

// 启动服务
startServer();

module.exports = { app, server, wss };