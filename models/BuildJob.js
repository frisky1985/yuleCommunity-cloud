const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');

// 构建任务状态枚举
const BuildStatus = {
  PENDING: 'pending',
  QUEUED: 'queued',
  BUILDING: 'building',
  SUCCESS: 'success',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  TIMEOUT: 'timeout'
};

// 支持的编译器
const CompilerType = {
  GCC_ARM: 'gcc-arm',
  IAR: 'iar',
  GREEN_HILLS: 'green-hills'
};

// 支持的芯片平台
const TargetPlatform = {
  IMX8: 'i.MX8',
  S32K: 'S32K',
  TC3XX: 'TC3xx',
  RH850: 'RH850'
};

// 构建日志子文档
const BuildLogSchema = new mongoose.Schema({
  timestamp: { type: Date, default: Date.now },
  level: { type: String, enum: ['info', 'warn', 'error', 'debug'], default: 'info' },
  message: { type: String, required: true },
  source: { type: String, default: 'build' }
});

// 构建任务模型
const BuildJobSchema = new mongoose.Schema({
  jobId: { 
    type: String, 
    default: () => uuidv4(),
    unique: true,
    index: true
  },
  userId: { type: String, required: true, index: true },
  
  // 项目配置
  projectName: { type: String, required: true },
  projectVersion: { type: String, default: '1.0.0' },
  
  // 构建配置
  compiler: { 
    type: String, 
    enum: Object.values(CompilerType),
    required: true 
  },
  targetPlatform: { 
    type: String, 
    enum: Object.values(TargetPlatform),
    required: true 
  },
  buildType: { 
    type: String, 
    enum: ['debug', 'release', 'production'],
    default: 'debug'
  },
  
  // 配置文件
  configFiles: [{
    originalName: String,
    storedName: String,
    path: String,
    size: Number,
    hash: String
  }],
  
  // 构建状态
  status: { 
    type: String, 
    enum: Object.values(BuildStatus),
    default: BuildStatus.PENDING
  },
  
  // 构建进度
  progress: { type: Number, default: 0, min: 0, max: 100 },
  
  // 构建日志
  logs: [BuildLogSchema],
  
  // 构建结果
  result: {
    outputPath: String,
    artifacts: [{
      name: String,
      path: String,
      size: Number,
      type: String
    }],
    warnings: { type: Number, default: 0 },
    errors: { type: Number, default: 0 },
    duration: Number, // 建构耗时（毫秒）
    binarySize: Number,
    memoryUsage: {
      ram: Number,
      flash: Number
    }
  },
  
  // 构建参数
  buildOptions: {
    optimizationLevel: { type: String, default: '-O0' },
    debugSymbols: { type: Boolean, default: true },
    warningsAsErrors: { type: Boolean, default: false },
    customFlags: [String]
  },
  
  // Docker 构建信息
  docker: {
    containerId: String,
    image: String,
    buildTime: Date
  },
  
  // 时间戳
  createdAt: { type: Date, default: Date.now },
  startedAt: Date,
  completedAt: Date,
  
  // 超时设置
  timeout: { type: Number, default: 1800 }, // 30分钟
  
  // 重试次数
  retryCount: { type: Number, default: 0 },
  maxRetries: { type: Number, default: 3 }
});

// 索引
BuildJobSchema.index({ userId: 1, createdAt: -1 });
BuildJobSchema.index({ status: 1, createdAt: 1 });
BuildJobSchema.index({ compiler: 1, targetPlatform: 1 });

// 虚拟字段：计算构建耗时
BuildJobSchema.virtual('buildDuration').get(function() {
  if (this.completedAt && this.startedAt) {
    return this.completedAt - this.startedAt;
  }
  return null;
});

// 方法：添加日志
BuildJobSchema.methods.addLog = function(level, message, source = 'build') {
  this.logs.push({ level, message, source, timestamp: new Date() });
  return this.save();
};

// 方法：更新状态
BuildJobSchema.methods.updateStatus = function(status, progress = null) {
  this.status = status;
  if (progress !== null) {
    this.progress = progress;
  }
  
  if (status === BuildStatus.BUILDING && !this.startedAt) {
    this.startedAt = new Date();
  }
  
  if ([BuildStatus.SUCCESS, BuildStatus.FAILED, BuildStatus.CANCELLED, BuildStatus.TIMEOUT].includes(status)) {
    this.completedAt = new Date();
  }
  
  return this.save();
};

// 静态方法：查找用户的所有任务
BuildJobSchema.statics.findByUser = function(userId, options = {}) {
  const query = this.find({ userId }).sort({ createdAt: -1 });
  
  if (options.limit) {
    query.limit(options.limit);
  }
  if (options.skip) {
    query.skip(options.skip);
  }
  
  return query.exec();
};

// 静态方法：查找待处理任务
BuildJobSchema.statics.findPending = function() {
  return this.find({ 
    status: { $in: [BuildStatus.PENDING, BuildStatus.QUEUED] }
  }).sort({ createdAt: 1 }).limit(10).exec();
};

const BuildJob = mongoose.model('BuildJob', BuildJobSchema);

module.exports = {
  BuildJob,
  BuildStatus,
  CompilerType,
  TargetPlatform
};