/**
 * Team Model
 * 团队模型
 */

const mongoose = require('mongoose');

const teamMemberSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  role: {
    type: String,
    enum: ['owner', 'admin', 'member'],
    default: 'member'
  },
  joinedAt: {
    type: Date,
    default: Date.now
  }
}, { _id: false });

const teamSchema = new mongoose.Schema({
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
  
  // 组织关联
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true
  },
  
  // 成员
  members: [teamMemberSchema],
  
  // 父团队（支持层级团队）
  parentTeamId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Team',
    index: true
  },
  
  // 状态
  status: {
    type: String,
    enum: ['active', 'archived'],
    default: 'active'
  },
  
  // 设置
  settings: {
    allowPublicProjects: {
      type: Boolean,
      default: false
    },
    requireApproval: {
      type: Boolean,
      default: false
    },
    autoAddMembers: {
      type: Boolean,
      default: false
    }
  },
  
  // 资源限额
  limits: {
    maxProjects: {
      type: Number,
      default: 10
    },
    maxStorage: {
      type: String,
      default: '1GB'
    }
  },
  
  // 元数据
  metadata: {
    type: Map,
    of: String
  },
  
  // 创建信息
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// 复合索引
teamSchema.index({ organizationId: 1, name: 1 }, { unique: true });
teamSchema.index({ organizationId: 1, status: 1 });
teamSchema.index({ 'members.userId': 1 });

// 虚拟字段 - 成员数
teamSchema.virtual('memberCount').get(function() {
  return this.members?.length || 0;
});

// 虚拟字段 - 项目数
teamSchema.virtual('projects', {
  ref: 'Project',
  localField: '_id',
  foreignField: 'teamId'
});

// 实例方法

// 添加成员
teamSchema.methods.addMember = async function(userId, role = 'member') {
  const existingMember = this.members.find(
    m => m.userId.toString() === userId.toString()
  );
  
  if (existingMember) {
    existingMember.role = role;
  } else {
    this.members.push({ userId, role });
  }
  
  return await this.save();
};

// 移除成员
teamSchema.methods.removeMember = async function(userId) {
  this.members = this.members.filter(
    m => m.userId.toString() !== userId.toString()
  );
  return await this.save();
};

// 更新成员角色
teamSchema.methods.updateMemberRole = async function(userId, newRole) {
  const member = this.members.find(
    m => m.userId.toString() === userId.toString()
  );
  
  if (!member) {
    throw new Error('成员不存在');
  }
  
  member.role = newRole;
  return await this.save();
};

// 检查是否是成员
teamSchema.methods.isMember = function(userId) {
  return this.members.some(
    m => m.userId.toString() === userId.toString()
  );
};

// 检查是否是管理员
teamSchema.methods.isAdmin = function(userId) {
  const member = this.members.find(
    m => m.userId.toString() === userId.toString()
  );
  return member && ['owner', 'admin'].includes(member.role);
};

// 检查是否是拥有者
teamSchema.methods.isOwner = function(userId) {
  const member = this.members.find(
    m => m.userId.toString() === userId.toString()
  );
  return member && member.role === 'owner';
};

// 获取所有成员ID
teamSchema.methods.getMemberIds = function() {
  return this.members.map(m => m.userId);
};

// 架构团队
teamSchema.methods.archive = async function() {
  this.status = 'archived';
  return await this.save();
};

// 激活团队
teamSchema.methods.activate = async function() {
  this.status = 'active';
  return await this.save();
};

// 静态方法

// 查找用户所属的所有团队
teamSchema.statics.findByUser = function(userId) {
  return this.find({ 'members.userId': userId });
};

// 查找组织下的所有团队
teamSchema.statics.findByOrganization = function(organizationId, options = {}) {
  const { includeArchived = false } = options;
  const query = { organizationId };
  
  if (!includeArchived) {
    query.status = 'active';
  }
  
  return this.find(query).sort({ createdAt: -1 });
};

// 查找用户具有管理权限的团队
teamSchema.statics.findByAdmin = function(userId) {
  return this.find({
    'members.userId': userId,
    'members.role': { $in: ['owner', 'admin'] }
  });
};

module.exports = mongoose.model('Team', teamSchema);
