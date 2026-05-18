/**
 * Rate Limiting Middleware
 * 流量限制中间件
 */

const redis = require('../utils/redis');

/**
 * 创建限流中间件
 */
const createRateLimiter = (options = {}) => {
  const {
    windowMs = 60 * 1000, // 1分钟
    max = 100, // 每个窗口最多请求数
    keyPrefix = 'ratelimit:',
    keyGenerator = (req) => req.ip,
    message = '请求过于频繁，请稍后重试',
    skipSuccessfulRequests = false,
    skipFailedRequests = false
  } = options;
  
  return async (req, res, next) => {
    try {
      const key = keyPrefix + keyGenerator(req);
      const now = Date.now();
      const windowStart = now - windowMs;
      
      // 清除过期的请求记录
      await redis.zremrangebyscore(key, 0, windowStart);
      
      // 获取当前窗口的请求数
      const requestCount = await redis.zcard(key);
      
      if (requestCount >= max) {
        const retryAfter = Math.ceil(windowMs / 1000);
        res.setHeader('Retry-After', retryAfter);
        return res.status(429).json({
          success: false,
          message,
          retryAfter
        });
      }
      
      // 记录本次请求
      await redis.zadd(key, now, `${now}-${Math.random()}`);
      await redis.pexpire(key, windowMs);
      
      // 设置响应头
      const remaining = Math.max(0, max - requestCount - 1);
      res.setHeader('X-RateLimit-Limit', max);
      res.setHeader('X-RateLimit-Remaining', remaining);
      res.setHeader('X-RateLimit-Window', windowMs);
      
      next();
      
    } catch (error) {
      console.error('Rate limit error:', error);
      // 限流器出错时允许请求继续
      next();
    }
  };
};

/**
 * API限流 - 针对API请求
 */
const apiLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 1000,
  keyPrefix: 'ratelimit:api:',
  keyGenerator: (req) => req.user?._id?.toString() || req.ip
});

/**
 * 登录限流 - 防止暴力破解
 */
const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15分钟
  max: 5, // 最多5次尝试
  keyPrefix: 'ratelimit:login:',
  keyGenerator: (req) => `login:${req.body.username || req.ip}`,
  message: '登录尝试次数过多，请15分钟后重试'
});

/**
 * 注册限流
 */
const registerLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000, // 1小时
  max: 10,
  keyPrefix: 'ratelimit:register:',
  keyGenerator: (req) => `register:${req.ip}`,
  message: '注册请求过多，请1小时后重试'
});

/**
 * 审计日志查询限流
 */
const auditQueryLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  keyPrefix: 'ratelimit:audit:',
  keyGenerator: (req) => req.user?._id?.toString() || req.ip
});

/**
 * License检查限流
 */
const licenseCheckLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 10,
  keyPrefix: 'ratelimit:license:',
  keyGenerator: () => 'global'
});

/**
 * 组织级别限流
 */
const organizationLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: (req) => {
    // 根据计划限制调整
    const limits = req.organization?.limits || {};
    return limits.requestsPerMinute || 500;
  },
  keyPrefix: 'ratelimit:org:',
  keyGenerator: (req) => req.user?.organizationId?.toString() || 'default'
});

module.exports = {
  createRateLimiter,
  apiLimiter,
  loginLimiter,
  registerLimiter,
  auditQueryLimiter,
  licenseCheckLimiter,
  organizationLimiter
};