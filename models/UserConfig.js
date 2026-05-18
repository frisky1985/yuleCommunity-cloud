const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');

// 用户配置模型
const UserConfigSchema = new mongoose.Schema({
  userId: { 
    type: String, 
    required: true, 
    unique: true,
    index: true 
  },
  
  // 用户基本信息
  username: { type: String, required: true },
  email: { type: String, required: true },
  
  // 默认构建配置
  defaultBuildConfig: {
    compiler: { 
      type: String, 
      enum: ['gcc-arm', 'iar', 'green-hills'],
      default: 'gcc-arm'
    },
    targetPlatform: { 
      type: String, 
      enum: ['i.MX8', 'S32K', 'TC3xx', 'RH850'],
      default: 'S32K'
    },
    buildType: { 
      type: String, 
      enum: ['debug', 'release', 'production'],
      default: 'debug'
    },
    optimizationLevel: { type: String, default: '-O0' },
    debugSymbols: { type: Boolean, default: true }
  },
  
  // 用户的配置文件模板
  configTemplates: [{
    templateId: { type: String, default: () => uuidv4() },
    name: { type: String, required: true },
    description: String,
    compiler: String,
    targetPlatform: String,
    files: [{
      originalName: String,
      storedName: String,
      path: String,
      contentType: String
    }],
    createdAt: { type: Date, default: Date.now }
  }],
  
  // 存储配置
  storage: {
    totalSpace: { type: Number, default: 1024 * 1024 * 1024 }, // 1GB 默认
    usedSpace: { type: Number, default: 0 },
    maxBuildsStored: { type: Number, default: 50 }
  },
  
  // 构建限额
  quotas: {
    maxConcurrentBuilds: { type: Number, default: 3 },
    maxDailyBuilds: { type: Number, default: 100 },
    buildTimeout: { type: Number, default: 1800 }, // 30分钟
    priority: { type: Number, default: 1 } // 1-5, 5为最高优先级
  },
  
  // 用户偏好设置
  preferences: {
    language: { type: String, default: 'zh-CN' },
    timezone: { type: String, default: 'Asia/Shanghai' },
    notifications: {
      email: { type: Boolean, default: true },
      webhook: String,
      onBuildSuccess: { type: Boolean, default: true },
      onBuildFailure: { type: Boolean, default: true }
    },
    theme: { type: String, default: 'dark' }
  },
  
  // API 密钥
  apiKeys: [{
    keyId: { type: String, default: () => uuidv4() },
    name: String,
    keyHash: String,
    permissions: [String],
    createdAt: { type: Date, default: Date.now },
    lastUsedAt: Date,
    expiresAt: Date,
    isActive: { type: Boolean, default: true }
  }],
  
  // 使用统计
  statistics: {
    totalBuilds: { type: Number, default: 0 },
    successfulBuilds: { type: Number, default: 0 },
    failedBuilds: { type: Number, default: 0 },
    lastBuildAt: Date,
    favoriteCompiler: String,
    favoritePlatform: String
  },
  
  // 账户状态
  accountStatus: {
    isActive: { type: Boolean, default: true },
    isVerified: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
    lastLoginAt: Date,
    subscriptionPlan: { type: String, default: 'free' }
  }
});

// 索引
UserConfigSchema.index({ 'accountStatus.subscriptionPlan': 1 });
UserConfigSchema.index({ 'statistics.totalBuilds': -1 });

// 方法：更新使用空间
UserConfigSchema.methods.updateStorage = async function(usedSpace) {
  this.storage.usedSpace = usedSpace;
  return this.save();
};

// 方法：添加配置模板
UserConfigSchema.methods.addTemplate = function(templateData) {
  this.configTemplates.push(templateData);
  return this.save();
};

// 方法：更新构建统计
UserConfigSchema.methods.updateBuildStats = function(success) {
  this.statistics.totalBuilds += 1;
  if (success) {
    this.statistics.successfulBuilds += 1;
  } else {
    this.statistics.failedBuilds += 1;
  }
  this.statistics.lastBuildAt = new Date();
  return this.save();
};

// 方法：检查是否可以创建新构建
UserConfigSchema.methods.canCreateBuild = function() {
  return this.accountStatus.isActive && 
         this.statistics.totalBuilds < this.quotas.maxDailyBuilds;
};

// 静态方法：查找或创建用户配置
UserConfigSchema.statics.findOrCreate = async function(userId, userData) {
  let config = await this.findOne({ userId });
  
  if (!config) {
    config = new this({
      userId,
      ...userData
    });
    await config.save();
  }
  
  return config;
};

const UserConfig = mongoose.model('UserConfig', UserConfigSchema);

module.exports = { UserConfig };