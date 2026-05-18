/**
 * Audit Log Model
 * 审计日志模型
 */

const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema({
  // 操作类型
  action: {
    type: String,
    required: true,
    index: true
  },
  
  // 用户信息
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true
  },
  username: {
    type: String,
    required: true,
    index: true
  },
  
  // 组织
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true
  },
  
  // 请求信息
  ip: {
    type: String,
    index: true
  },
  userAgent: String,
  method: {
    type: String,
    enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
    index: true
  },
  path: {
    type: String,
    index: true
  },
  
  // 请求详情
  query: {
    type: mongoose.Schema.Types.Mixed
  },
  body: {
    type: mongoose.Schema.Types.Mixed
  },
  params: {
    type: mongoose.Schema.Types.Mixed
  },
  
  // 资源
  resourceId: {
    type: mongoose.Schema.Types.ObjectId
  },
  resourceType: String,
  
  // 响应信息
  statusCode: Number,
  duration: Number, // 响应时间（毫秒）
  
  // 结果
  success: {
    type: Boolean,
    default: true,
    index: true
  },
  errorMessage: String,
  
  // 附加元数据
  metadata: {
    type: mongoose.Schema.Types.Mixed
  },
  
  // 危险等级
  severity: {
    type: String,
    enum: ['low', 'medium', 'high', 'critical'],
    default: 'low'
  },
  
  // 是否已警告
  alerted: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: {
    createdAt: true,
    updatedAt: false
  }
});

// 复合索引
auditLogSchema.index({ organizationId: 1, createdAt: -1 });
auditLogSchema.index({ userId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ ip: 1, createdAt: -1 });
auditLogSchema.index({ success: 1, createdAt: -1 });

// TTL索引 - 自动清理旧日志（默认365天）
auditLogSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 365 * 24 * 60 * 60 }
);

// 静态方法
auditLogSchema.statics.findByUser = function(userId, options = {}) {
  const { limit = 100, skip = 0 } = options;
  return this.find({ userId })
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit);
};

auditLogSchema.statics.findByOrganization = function(organizationId, options = {}) {
  const { limit = 100, skip = 0 } = options;
  return this.find({ organizationId })
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit);
};

auditLogSchema.statics.findFailedLogins = function(options = {}) {
  const { startDate, endDate, limit = 100 } = options;
  const query = { action: 'USER_LOGIN_FAILED' };
  
  if (startDate || endDate) {
    query.createdAt = {};
    if (startDate) query.createdAt.$gte = new Date(startDate);
    if (endDate) query.createdAt.$lte = new Date(endDate);
  }
  
  return this.find(query)
    .sort({ createdAt: -1 })
    .limit(limit);
};

auditLogSchema.statics.getLoginStats = async function(userId, days = 30) {
  const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  
  return this.aggregate([
    {
      $match: {
        userId: new mongoose.Types.ObjectId(userId),
        action: { $in: ['USER_LOGIN', 'USER_LOGIN_FAILED'] },
        createdAt: { $gte: startDate }
      }
    },
    {
      $group: {
        _id: '$success',
        count: { $sum: 1 }
      }
    }
  ]);
};

module.exports = mongoose.model('AuditLog', auditLogSchema);
