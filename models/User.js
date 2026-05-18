const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

// 用户模型
const UserSchema = new mongoose.Schema({
  userId: {
    type: String,
    default: () => uuidv4(),
    unique: true,
    index: true
  },
  
  // 基本信息
  username: {
    type: String,
    required: true,
    trim: true,
    minlength: 2,
    maxlength: 50
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  password: {
    type: String,
    required: true,
    minlength: 6
  },
  
  // 头像
  avatar: {
    type: String,
    default: null
  },
  
  // 角色
  role: {
    type: String,
    enum: ['user', 'vip', 'admin', 'super_admin'],
    default: 'user'
  },
  
  // 账户状态
  isActive: {
    type: Boolean,
    default: true
  },
  isVerified: {
    type: Boolean,
    default: false
  },
  
  // 认证相关
  auth: {
    provider: {
      type: String,
      enum: ['local', 'github', 'gitlab', 'google'],
      default: 'local'
    },
    providerId: String,
    mfaEnabled: {
      type: Boolean,
      default: false
    },
    mfaSecret: String,
    mfaVerified: {
      type: Boolean,
      default: false
    }
  },
  
  // 个人信息
  profile: {
    bio: String,
    company: String,
    location: String,
    website: String,
    github: String,
    skills: [String]
  },
  
  // 组织关联
  organizationId: {
    type: String,
    default: null
  },
  teamId: {
    type: String,
    default: null
  },
  
  // 时间戳
  lastLoginAt: Date,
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
UserSchema.index({ email: 1 });
UserSchema.index({ userId: 1 });
UserSchema.index({ role: 1 });
UserSchema.index({ 'auth.providerId': 1 });

// 密码加密
UserSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  
  try {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error);
  }
});

// 比较密码
UserSchema.methods.comparePassword = async function(candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

// 更新登录时间
UserSchema.methods.updateLastLogin = function() {
  this.lastLoginAt = new Date();
  return this.save();
};

// 隐藏敏感字段
UserSchema.methods.toJSON = function() {
  const obj = this.toObject();
  delete obj.password;
  delete obj.auth.mfaSecret;
  return obj;
};

// 静态方法：根据邮箱查找用户
UserSchema.statics.findByEmail = function(email) {
  return this.findOne({ email: email.toLowerCase() });
};

// 静态方法：根据用户ID查找
UserSchema.statics.findByUserId = function(userId) {
  return this.findOne({ userId });
};

// 静态方法：根据提供商ID查找（OAuth用）
UserSchema.statics.findByProviderId = function(provider, providerId) {
  return this.findOne({ 
    'auth.provider': provider,
    'auth.providerId': providerId 
  });
};

const User = mongoose.model('User', UserSchema);

module.exports = User;
