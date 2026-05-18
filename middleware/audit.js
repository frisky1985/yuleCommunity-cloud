/**
 * Audit Log Middleware
 * 审计日志中间件 - 自动记录用户操作
 */

const auditService = require('../services/auditService');
const enterpriseConfig = require('../config/enterprise');

/**
 * 自动记录操作日志
 */
const auditLog = (action, options = {}) => {
  return async (req, res, next) => {
    // 如果审计未启用，直接跳过
    if (!enterpriseConfig.audit.enabled) {
      return next();
    }
    
    const startTime = Date.now();
    
    // 保存原始json方法
    const originalJson = res.json.bind(res);
    
    res.json = function(data) {
      const duration = Date.now() - startTime;
      
      // 异步记录日志，不阻塞响应
      auditService.log({
        action,
        userId: req.user?._id,
        username: req.user?.username || 'anonymous',
        organizationId: req.user?.organizationId,
        ip: req.ip || req.connection.remoteAddress,
        userAgent: req.get('user-agent'),
        method: req.method,
        path: req.path,
        query: options.includeQuery ? req.query : undefined,
        body: options.includeBody ? sanitizeBody(req.body) : undefined,
        params: options.includeParams ? req.params : undefined,
        resourceId: options.resourceId ? req.params[options.resourceId] : undefined,
        statusCode: res.statusCode,
        duration,
        success: res.statusCode < 400,
        metadata: options.metadata
      }).catch(err => console.error('Audit log error:', err));
      
      return originalJson(data);
    };
    
    next();
  };
};

/**
 * 记录登录事件
 */
const auditLogin = async (req, user, success, reason) => {
  if (!enterpriseConfig.audit.enabled) return;
  
  await auditService.log({
    action: success ? 'USER_LOGIN' : 'USER_LOGIN_FAILED',
    userId: user?._id,
    username: user?.username || req.body.username,
    organizationId: user?.organizationId,
    ip: req.ip || req.connection.remoteAddress,
    userAgent: req.get('user-agent'),
    method: 'POST',
    path: req.path,
    success,
    metadata: reason ? { reason } : undefined
  });
};

/**
 * 记录登出事件
 */
const auditLogout = async (req) => {
  if (!enterpriseConfig.audit.enabled) return;
  
  await auditService.log({
    action: 'USER_LOGOUT',
    userId: req.user?._id,
    username: req.user?.username,
    organizationId: req.user?.organizationId,
    ip: req.ip || req.connection.remoteAddress,
    userAgent: req.get('user-agent'),
    method: 'POST',
    path: req.path,
    success: true
  });
};

/**
 * 记录配置变更
 */
const auditConfigChange = async (req, configType, changes) => {
  if (!enterpriseConfig.audit.enabled) return;
  
  await auditService.log({
    action: 'CONFIG_CHANGE',
    userId: req.user?._id,
    username: req.user?.username,
    organizationId: req.user?.organizationId,
    ip: req.ip || req.connection.remoteAddress,
    method: req.method,
    path: req.path,
    success: true,
    metadata: {
      configType,
      changes: sanitizeChanges(changes)
    }
  });
};

/**
 * 清理敏感字段
 */
function sanitizeBody(body) {
  if (!body || typeof body !== 'object') return body;
  
  const sensitiveFields = ['password', 'token', 'secret', 'key', 'credential'];
  const sanitized = { ...body };
  
  for (const field of sensitiveFields) {
    if (sanitized[field]) {
      sanitized[field] = '***REDACTED***';
    }
  }
  
  return sanitized;
}

/**
 * 清理配置变更
 */
function sanitizeChanges(changes) {
  if (!changes || typeof changes !== 'object') return changes;
  
  const sanitized = {};
  for (const [key, value] of Object.entries(changes)) {
    if (typeof value === 'object' && value !== null) {
      sanitized[key] = {
        from: sanitizeBody(value.from),
        to: sanitizeBody(value.to)
      };
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

module.exports = {
  auditLog,
  auditLogin,
  auditLogout,
  auditConfigChange
};