/**
 * Organization Model
 * 组织模型
 */

const mongoose = require('mongoose');

const organizationSchema = new mongoose.Schema({
  // 基本信息
  name: {
    type: String,
    required: true,
    trim: true,
    maxlength: 100
  },
  description: {
    type: String,
    maxlength: 500
  },
  
  // 状态
  status: {
    type: String,
    enum: ['active', 'suspended', 'deleted'],
    default: 'active'
  },
  
  // 授权关联
  licenseId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'License'
  },
  
  // 设置
  settings: {
    theme: {
      type: String,
      default: 'default'
    },
    language: {
      type: String,
      default: 'zh-CN'
    },
    timezone: {
      type: String,
      default: 'Asia/Shanghai'
    },
    allowPublicProjects: {
      type: Boolean,
      default: false
    },
    requireApproval: {
      type: Boolean,
      default: false
    },
    maxStoragePerUser: {
      type: Number,
      default: 1024 * 1024 * 1024 // 1GB
    }
  },
  
  // SSO配置
  ssoConfig: {
    enabled: {
      type: Boolean,
      default: false
    },
    provider: {
      type: String,
      enum: ['saml', 'oauth2', 'oidc']
    },
    clientId: String,
    clientSecret: String,
    authorizationUrl: String,
    tokenUrl: String,
    userInfoUrl: String,
    redirectUri: String,
    ssoUrl: String,
    metadataUrl: String,
    scope: String,
    certificate: String
  },
  
  // 限制
  limits: {
    maxUsers: {
      type: Number,
      default: 100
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
    }
  },
  
  // 计费
  billing: {
    plan: {
      type: String,
      enum: ['trial', 'basic', 'professional', 'enterprise'],
      default: 'trial'
    },
    stripeCustomerId: String,
    stripeSubscriptionId: String,
    billingEmail: String,
    billingAddress: {
      street: String,
      city: String,
      state: String,
      zip: String,
      country: String
    }
  },
  
  // 元数据
  metadata: {
    type: Map,
    of: String
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// 索引
organizationSchema.index({ name: 1 });
organizationSchema.index({ status: 1 });
organizationSchema.index({ licenseId: 1 });
organizationSchema.index({ createdAt: -1 });

// 虚拟字段 - 用户数
organizationSchema.virtual('userCount', {
  ref: 'User',
  localField: '_id',
  foreignField: 'organizationId',
  count: true
});

// 虚拟字段 - 团队数
organizationSchema.virtual('teamCount', {
  ref: 'Team',
  localField: '_id',
  foreignField: 'organizationId',
  count: true
});

// 实例方法
organizationSchema.methods.isActive = function() {
  return this.status === 'active';
};

organizationSchema.methods.suspend = async function() {
  this.status = 'suspended';
  await this.save();
};

organizationSchema.methods.activate = async function() {
  this.status = 'active';
  await this.save();
};

module.exports = mongoose.model('Organization', organizationSchema);
