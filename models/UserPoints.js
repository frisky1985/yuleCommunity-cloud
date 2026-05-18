const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');

// 积分历史记录子文档
const PointsHistorySchema = new mongoose.Schema({
  historyId: {
    type: String,
    default: () => uuidv4()
  },
  
  // 积分变动类型
  action: {
    type: String,
    required: true,
    enum: [
      'article.read',      // 阅读文章
      'article.like',      // 点赞文章
      'article.bookmark',  // 收藏文章
      'article.share',     // 分享文章
      'article.comment',   // 评论文章
      'article.publish',   // 发布文章
      'build.success',     // 构建成功
      'build.share',       // 分享构建
      'pr.merged',         // PR 合并
      'issue.created',     // 创建 Issue
      'issue.resolved',    // 解决 Issue
      'module.published',  // 发布模块
      'daily.login',       // 每日登录
      'profile.complete',  // 完善资料
      'invite.user',       // 邀请用户
      'admin.adjust'       // 管理员调整
    ]
  },
  
  // 变动积分数（可正可负）
  points: {
    type: Number,
    required: true
  },
  
  // 变动后的积分余额
  balance: {
    type: Number,
    required: true
  },
  
  // 描述
  description: {
    type: String,
    required: true
  },
  
  // 关联内容
  reference: {
    type: {
      type: String,
      enum: ['article', 'build', 'pr', 'issue', 'module', 'user']
    },
    id: String,
    title: String,
    url: String
  },
  
  // 是否触发每日限额
  countsTowardsDaily: {
    type: Boolean,
    default: true
  },
  
  // 记录时间
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// 用户积分主模型
const UserPointsSchema = new mongoose.Schema({
  userId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  
  // 当前积分余额
  total: {
    type: Number,
    default: 0
  },
  
  // 积分历史（限制保存数量，避免无限增长）
  history: {
    type: [PointsHistorySchema],
    default: [],
    validate: [function(val) {
      return val.length <= 1000; // 最多保存1000条记录
    }, '历史记录超出限制']
  },
  
  // 每日限额记录（格式: YYYY-MM-DD）
  dailyLimits: {
    type: Map,
    of: {
      count: { type: Number, default: 0 },
      points: { type: Number, default: 0 }
    },
    default: {}
  },
  
  // 等级信息（根据积分自动计算）
  level: {
    current: {
      type: Number,
      default: 1
    },
    title: {
      type: String,
      default: '新手'
    },
    nextLevelPoints: {
      type: Number,
      default: 100
    },
    progress: {
      type: Number,
      default: 0 // 0-100
    }
  },
  
  // 统计
  statistics: {
    totalEarned: { type: Number, default: 0 },
    totalSpent: { type: Number, default: 0 },
    favoriteAction: { type: String, default: null },
    lastActionAt: { type: Date, default: null }
  },
  
  // 元数据
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

// 索引
UserPointsSchema.index({ userId: 1 });
UserPointsSchema.index({ total: -1 }); // 排行榜索引
UserPointsSchema.index({ 'history.createdAt': -1 });

// 积分规则配置
const POINTS_RULES = {
  'article.read': { points: 1, dailyLimit: 10 },
  'article.like': { points: 2, dailyLimit: 20 },
  'article.bookmark': { points: 3, dailyLimit: 10 },
  'article.share': { points: 5, dailyLimit: 5 },
  'article.comment': { points: 5, dailyLimit: 10 },
  'article.publish': { points: 50, dailyLimit: 5 },
  'build.success': { points: 10, dailyLimit: 5 },
  'build.share': { points: 5, dailyLimit: 5 },
  'pr.merged': { points: 50 },
  'issue.created': { points: 5, dailyLimit: 10 },
  'issue.resolved': { points: 20 },
  'module.published': { points: 100 },
  'daily.login': { points: 5 },
  'profile.complete': { points: 20 },
  'invite.user': { points: 30 },
  'admin.adjust': { points: 0 } // 管理员调整无限制
};

// 等级配置
const LEVEL_CONFIG = [
  { level: 1, title: '新手', minPoints: 0 },
  { level: 2, title: '学徒', minPoints: 100 },
  { level: 3, title: '工程师', minPoints: 300 },
  { level: 4, title: '高级工程师', minPoints: 600 },
  { level: 5, title: '专家', minPoints: 1000 },
  { level: 6, title: '大牛', minPoints: 2000 },
  { level: 7, title: '传说', minPoints: 5000 }
];

// 计算等级
function calculateLevel(totalPoints) {
  let currentLevel = LEVEL_CONFIG[0];
  let nextLevel = LEVEL_CONFIG[1];
  
  for (let i = 0; i < LEVEL_CONFIG.length; i++) {
    if (totalPoints >= LEVEL_CONFIG[i].minPoints) {
      currentLevel = LEVEL_CONFIG[i];
      nextLevel = LEVEL_CONFIG[i + 1] || null;
    } else {
      break;
    }
  }
  
  let progress = 100;
  if (nextLevel) {
    const range = nextLevel.minPoints - currentLevel.minPoints;
    const earned = totalPoints - currentLevel.minPoints;
    progress = Math.min(100, Math.floor((earned / range) * 100));
  }
  
  return {
    current: currentLevel.level,
    title: currentLevel.title,
    nextLevelPoints: nextLevel ? nextLevel.minPoints : null,
    progress
  };
}

// 获取今日日期字符串
function getTodayKey() {
  return new Date().toISOString().split('T')[0];
}

// 方法：添加积分
UserPointsSchema.methods.addPoints = async function(action, options = {}) {
  const rule = POINTS_RULES[action];
  if (!rule) {
    throw new Error(`未知的积分动作: ${action}`);
  }
  
  const { description, reference, bypassDailyLimit = false } = options;
  const points = rule.points;
  
  // 检查每日限额
  if (!bypassDailyLimit && rule.dailyLimit) {
    const todayKey = getTodayKey();
    const todayRecord = this.dailyLimits.get(todayKey) || { count: 0, points: 0 };
    
    if (todayRecord.count >= rule.dailyLimit) {
      return {
        success: false,
        reason: 'daily_limit_reached',
        message: `今日${action}次数已达上限(${rule.dailyLimit}次)`
      };
    }
    
    // 更新每日记录
    todayRecord.count += 1;
    todayRecord.points += points;
    this.dailyLimits.set(todayKey, todayRecord);
  }
  
  // 更新总积分
  this.total += points;
  this.statistics.totalEarned += points;
  this.statistics.lastActionAt = new Date();
  
  // 更新等级
  this.level = calculateLevel(this.total);
  
  // 添加历史记录
  const historyEntry = {
    action,
    points,
    balance: this.total,
    description: description || `通过${action}获得积分`,
    reference,
    countsTowardsDaily: !bypassDailyLimit && !!rule.dailyLimit
  };
  
  this.history.unshift(historyEntry);
  
  // 限制历史记录数量
  if (this.history.length > 1000) {
    this.history = this.history.slice(0, 1000);
  }
  
  this.updatedAt = new Date();
  await this.save();
  
  return {
    success: true,
    points,
    total: this.total,
    level: this.level
  };
};

// 方法：扣除积分
UserPointsSchema.methods.deductPoints = async function(points, reason, options = {}) {
  if (points <= 0) {
    throw new Error('扣除积分必须大于0');
  }
  
  if (this.total < points) {
    return {
      success: false,
      reason: 'insufficient_points',
      message: '积分不足'
    };
  }
  
  this.total -= points;
  this.statistics.totalSpent += points;
  
  // 添加扣除记录
  const historyEntry = {
    action: 'admin.adjust',
    points: -points,
    balance: this.total,
    description: reason,
    countsTowardsDaily: false
  };
  
  this.history.unshift(historyEntry);
  
  if (this.history.length > 1000) {
    this.history = this.history.slice(0, 1000);
  }
  
  this.updatedAt = new Date();
  await this.save();
  
  return {
    success: true,
    points: -points,
    total: this.total
  };
};

// 方法：获取今日统计
UserPointsSchema.methods.getTodayStats = function() {
  const todayKey = getTodayKey();
  const todayRecord = this.dailyLimits.get(todayKey) || { count: 0, points: 0 };
  
  // 计算各动作今日使用次数
  const todayActions = {};
  this.history.forEach(h => {
    const hDate = new Date(h.createdAt).toISOString().split('T')[0];
    if (hDate === todayKey && h.countsTowardsDaily) {
      todayActions[h.action] = (todayActions[h.action] || 0) + 1;
    }
  });
  
  return {
    date: todayKey,
    ...todayRecord,
    actions: todayActions
  };
};

// 静态方法：获取或创建用户积分记录
UserPointsSchema.statics.findOrCreate = async function(userId) {
  let record = await this.findOne({ userId });
  
  if (!record) {
    record = new this({ userId });
    await record.save();
  }
  
  return record;
};

// 静态方法：获取排行榜
UserPointsSchema.statics.getLeaderboard = async function(options = {}) {
  const { limit = 50, skip = 0 } = options;
  
  return this.find()
    .sort({ total: -1 })
    .limit(limit)
    .skip(skip)
    .select('userId total level statistics.lastActionAt')
    .lean();
};

// 静态方法：获取积分规则
UserPointsSchema.statics.getPointsRules = function() {
  return POINTS_RULES;
};

const UserPoints = mongoose.model('UserPoints', UserPointsSchema);

module.exports = { UserPoints, POINTS_RULES, LEVEL_CONFIG };
