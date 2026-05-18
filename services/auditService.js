/**
 * Audit Log Service
 * 审计日志服务
 */

const AuditLog = require('../models/AuditLog');
const enterpriseConfig = require('../config/enterprise');

class AuditService {
  constructor() {
    this.buffer = [];
    this.flushInterval = null;
    this.startFlushTimer();
  }

  /**
   * 记录审计日志
   */
  async log(data) {
    if (!enterpriseConfig.audit.enabled) {
      return null;
    }

    const logEntry = {
      action: data.action,
      userId: data.userId,
      username: data.username || 'anonymous',
      organizationId: data.organizationId,
      ip: data.ip,
      userAgent: data.userAgent,
      method: data.method,
      path: data.path,
      query: data.query,
      body: data.body,
      params: data.params,
      resourceId: data.resourceId,
      statusCode: data.statusCode,
      duration: data.duration,
      success: data.success !== false,
      metadata: data.metadata,
      createdAt: new Date()
    };

    // 如果是重要操作，立即写入
    if (this.isCriticalAction(data.action)) {
      return await this.saveImmediate(logEntry);
    }

    // 否则加入缓冲区
    this.buffer.push(logEntry);
    
    // 缓冲区过大时立即刷新
    if (this.buffer.length >= 100) {
      await this.flush();
    }

    return logEntry;
  }

  /**
   * 立即保存日志
   */
  async saveImmediate(logEntry) {
    try {
      const log = new AuditLog(logEntry);
      await log.save();
      return log;
    } catch (error) {
      console.error('Failed to save audit log:', error);
      return null;
    }
  }

  /**
   * 检查是否是关键操作
   */
  isCriticalAction(action) {
    const criticalActions = [
      'USER_LOGIN',
      'USER_LOGOUT',
      'USER_CREATE',
      'USER_DELETE',
      'ORG_CREATE',
      'ORG_DELETE',
      'LICENSE_UPDATE',
      'CONFIG_CHANGE',
      'SECURITY_ALERT'
    ];
    return criticalActions.includes(action);
  }

  /**
   * 启动定时刷新
   */
  startFlushTimer() {
    // 每5秒刷新一次缓冲区
    this.flushInterval = setInterval(() => {
      this.flush();
    }, 5000);
  }

  /**
   * 刷新缓冲区到数据库
   */
  async flush() {
    if (this.buffer.length === 0) return;

    const logs = [...this.buffer];
    this.buffer = [];

    try {
      await AuditLog.insertMany(logs, { ordered: false });
    } catch (error) {
      console.error('Failed to flush audit logs:', error);
      // 将失败的日志重新放回缓冲区
      this.buffer.unshift(...logs);
    }
  }

  /**
   * 导出为CSV格式
   */
  exportToCSV(logs) {
    const headers = [
      'ID',
      'Action',
      'Username',
      'IP',
      'Method',
      'Path',
      'StatusCode',
      'Duration',
      'Success',
      'CreatedAt'
    ];

    const rows = logs.map(log => [
      log._id,
      log.action,
      log.username,
      log.ip,
      log.method,
      log.path,
      log.statusCode,
      log.duration,
      log.success,
      log.createdAt
    ]);

    // 转义CSV字段
    const escapeCSV = (value) => {
      if (value === null || value === undefined) return '';
      const str = String(value);
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.map(escapeCSV).join(','))
    ].join('\n');

    return csvContent;
  }

  /**
   * 查询用户活动
   */
  async getUserActivity(userId, options = {}) {
    const { startDate, endDate, limit = 100 } = options;
    
    const query = { userId };
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }

    return await AuditLog.find(query)
      .sort({ createdAt: -1 })
      .limit(parseInt(limit))
      .lean();
  }

  /**
   * 获取安全事件
   */
  async getSecurityEvents(options = {}) {
    const { startDate, limit = 50 } = options;
    
    const securityActions = [
      'USER_LOGIN_FAILED',
      'UNAUTHORIZED_ACCESS',
      'PERMISSION_DENIED',
      'SECURITY_ALERT'
    ];

    const query = {
      action: { $in: securityActions }
    };

    if (startDate) {
      query.createdAt = { $gte: new Date(startDate) };
    }

    return await AuditLog.find(query)
      .sort({ createdAt: -1 })
      .limit(parseInt(limit))
      .lean();
  }

  /**
   * 清理旧日志
   */
  async cleanupOldLogs(retentionDays = null) {
    const days = retentionDays || enterpriseConfig.audit.retentionDays;
    const cutoffDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const result = await AuditLog.deleteMany({
      createdAt: { $lt: cutoffDate }
    });

    return {
      deletedCount: result.deletedCount,
      cutoffDate
    };
  }

  /**
   * 稳定性检查 - 检查是否有异常活动
   */
  async detectAnomalies(userId, timeWindow = 3600000) {
    const startTime = new Date(Date.now() - timeWindow);
    
    const recentLogs = await AuditLog.find({
      userId,
      createdAt: { $gte: startTime }
    }).lean();

    const anomalies = {
      failedLogins: 0,
      unusualIPs: new Set(),
      suspiciousActions: []
    };

    const ipMap = new Map();

    for (const log of recentLogs) {
      if (log.action === 'USER_LOGIN_FAILED') {
        anomalies.failedLogins++;
      }

      if (log.ip) {
        ipMap.set(log.ip, (ipMap.get(log.ip) || 0) + 1);
        anomalies.unusualIPs.add(log.ip);
      }

      if (['USER_DELETE', 'CONFIG_CHANGE', 'LICENSE_UPDATE'].includes(log.action)) {
        anomalies.suspiciousActions.push(log);
      }
    }

    // 检查是否有异常
    const isAnomalous = 
      anomalies.failedLogins >= 5 ||
      anomalies.unusualIPs.size >= 3 ||
      anomalies.suspiciousActions.length >= 3;

    return {
      isAnomalous,
      details: {
        failedLoginAttempts: anomalies.failedLogins,
        uniqueIPs: Array.from(anomalies.unusualIPs),
        suspiciousActionCount: anomalies.suspiciousActions.length
      }
    };
  }
}

module.exports = new AuditService();