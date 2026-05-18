/**
 * License Model
 * 授权模型
 */

const mongoose = require('mongoose');

const licenseSchema = new mongoose.Schema({
  // License密钥
  key: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  
  // License类型
  type: {
    type: String,
    enum: ['trial', 'basic', 'professional', 'enterprise', 'custom'],
    required: true
  },
  
  // 状态
  status: {
    type: String,
    enum: ['active', 'expiring', 'expired', 'grace_period', 'suspended'],
    default: 'active',
    index: true
  },
  
  // 时间
  issuedAt: {
    type: Date,
    required: true,
    default: Date.now
  },
  expiresAt: {
    type: Date,
    index: true
  },
  
  // 关联组织
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true
  },
  
  // 是否默认License
  isDefault: {
    type: Boolean,
    default: false
  },
  
  // 限制配置
  limits: {
    maxUsers: {
      type: Number,
      default: 100
    },
    maxOrganizations: {
      type: Number,
      default: 1
    },
    maxTeams: {
      type: Number,
      default: 20
    },
    maxProjects: {
      type: Number,
      default: 100
    },
    maxStorage: {
      type: String,
      default: '10GB'
    },
    maxApiCalls: {
      type: Number,
      default: 100000 // 每月API调用次数
    },
    maxConcurrentUsers: {
      type: Number,
      default: 50
    }
  },
  
  // 功能开关
  features: [{
    type: String,
    enum: [
      'ldap',
      'sso',
      'audit',
      'rbac',
      'multiTenant',
      'api',
      'webhook',
      'customDomain',
      'prioritySupport',
      'sla'
    ]
  }],
  
  // 计费信息
  billing: {
    amount: Number,
    currency: {
      type: String,
      default: 'CNY'
    },
    interval: {
      type: String,
      enum: ['monthly', 'yearly', 'one-time'],
      default: 'yearly'
    },
    invoiceId: String
  },
  
  // 元数据
  metadata: {
    issuedBy: String,
    orderId: String,
    customerId: String,
    notes: String,
    customFields: {
      type: Map,
      of: String
    }
  },
  
  // 最后检查时间
  lastCheckedAt: {
    type: Date,
    default: Date.now
  },
  
  // 检查结果
  lastCheckResult: {
    valid: Boolean,
    message: String,
    checkedAt: Date
  }
}, {
  timestamps: true
});

// 索引
licenseSchema.index({ organizationId: 1, status: 1 });
licenseSchema.index({ expiresAt: 1, status: 1 });
licenseSchema.index({ type: 1, status: 1 });

// 实例方法

// 检查是否过期
licenseSchema.methods.isExpired = function() {
  if (!this.expiresAt) return false;
  return new Date() > this.expiresAt;
};

// 检查是否即将过期（30天内）
licenseSchema.methods.isExpiringSoon = function(days = 30) {
  if (!this.expiresAt || this.isExpired()) return false;
  const daysUntilExpiry = Math.ceil((this.expiresAt - new Date()) / (1000 * 60 * 60 * 24));
  return daysUntilExpiry <= days;
};

// 获取剩余天数
licenseSchema.methods.getDaysRemaining = function() {
  if (!this.expiresAt) return null;
  const diff = this.expiresAt - new Date();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
};

// 更新状态
licenseSchema.methods.updateStatus = async function() {
  if (this.status === 'suspended') return this.status;
  
  if (this.isExpired()) {
    this.status = 'expired';
  } else if (this.isExpiringSoon(30)) {
    this.status = 'expiring';
  } else {
    this.status = 'active';
  }
  
  this.lastCheckedAt = new Date();
  await this.save();
  return this.status;
};

// 检查是否包含某功能
licenseSchema.methods.hasFeature = function(feature) {
  return this.features.includes(feature);
};

// 静态方法

// 查找过期的License
licenseSchema.statics.findExpired = function() {
  return this.find({
    expiresAt: { $lt: new Date() },
    status: { $nin: ['expired', 'suspended'] }
  });
};

// 查找即将过期的License
licenseSchema.statics.findExpiringSoon = function(days = 30) {
  const expiryThreshold = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return this.find({
    expiresAt: { 
      $gte: new Date(),
      $lte: expiryThreshold
    },
    status: 'active'
  });
};

// 根据类型获取默认功能列表
licenseSchema.statics.getDefaultFeatures = function(type) {
  const featureMap = {
    trial: ['audit', 'rbac'],
    basic: ['audit', 'rbac', 'api'],
    professional: ['ldap', 'sso', 'audit', 'rbac', 'api', 'webhook', 'customDomain'],
    enterprise: ['ldap', 'sso', 'audit', 'rbac', 'multiTenant', 'api', 'webhook', 'customDomain', 'prioritySupport', 'sla']
  };
  return featureMap[type] || featureMap.basic;
};

module.exports = mongoose.model('License', licenseSchema);
