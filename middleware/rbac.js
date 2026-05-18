/**
 * Role-Based Access Control (RBAC) Middleware
 * 基于角色的权限控制中间件
 */

const enterpriseConfig = require('../config/enterprise');

// 角色层级定义（数字越大权限越高）
const ROLE_HIERARCHY = {
  'viewer': 1,
  'developer': 2,
  'admin': 3,
  'superadmin': 4
};

// 权限定义
const PERMISSIONS = {
  // 用户管理
  'user:read': ['viewer', 'developer', 'admin', 'superadmin'],
  'user:create': ['admin', 'superadmin'],
  'user:update': ['admin', 'superadmin'],
  'user:delete': ['admin', 'superadmin'],
  
  // 组织管理
  'org:read': ['viewer', 'developer', 'admin', 'superadmin'],
  'org:create': ['superadmin'],
  'org:update': ['admin', 'superadmin'],
  'org:delete': ['superadmin'],
  
  // 团队管理
  'team:read': ['viewer', 'developer', 'admin', 'superadmin'],
  'team:create': ['admin', 'superadmin'],
  'team:update': ['admin', 'superadmin'],
  'team:delete': ['admin', 'superadmin'],
  
  // 项目管理
  'project:read': ['viewer', 'developer', 'admin', 'superadmin'],
  'project:create': ['developer', 'admin', 'superadmin'],
  'project:update': ['developer', 'admin', 'superadmin'],
  'project:delete': ['admin', 'superadmin'],
  
  // 配置管理
  'config:read': ['viewer', 'developer', 'admin', 'superadmin'],
  'config:update': ['admin', 'superadmin'],
  
  // 审计日志
  'audit:read': ['admin', 'superadmin'],
  'audit:export': ['admin', 'superadmin'],
  
  // 授权管理
  'license:read': ['admin', 'superadmin'],
  'license:manage': ['superadmin'],
  
  // 系统管理
  'system:admin': ['superadmin']
};

/**
 * 检查用户角色
 */
const requireRole = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        success: false, 
        message: '需要登录' 
      });
    }
    
    const userRole = req.user.role || 'viewer';
    
    if (!roles.includes(userRole)) {
      return res.status(403).json({ 
        success: false, 
        message: '权限不足' 
      });
    }
    
    next();
  };
};

/**
 * 检查特定权限
 */
const requirePermission = (...permissions) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        success: false, 
        message: '需要登录' 
      });
    }
    
    const userRole = req.user.role || 'viewer';
    
    // 超级管理员拥有所有权限
    if (userRole === 'superadmin') {
      return next();
    }
    
    // 检查每个需要的权限
    for (const permission of permissions) {
      const allowedRoles = PERMISSIONS[permission] || [];
      if (!allowedRoles.includes(userRole)) {
        return res.status(403).json({ 
          success: false, 
          message: '权限不足',
          required: permission
        });
      }
    }
    
    next();
  };
};

/**
 * 检查资源所有权（用户只能访问自己或同组织的资源）
 */
const requireResourceAccess = (options = {}) => {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        success: false, 
        message: '需要登录' 
      });
    }
    
    const { resourceId, resourceModel, ownerField = 'createdBy' } = options;
    const targetId = req.params[resourceId] || req.body[resourceId];
    
    if (!targetId) {
      return next();
    }
    
    // 超级管理员无限制
    if (req.user.role === 'superadmin') {
      return next();
    }
    
    try {
      const Model = require(`../models/${resourceModel}`);
      const resource = await Model.findById(targetId);
      
      if (!resource) {
        return res.status(404).json({ 
          success: false, 
          message: '资源不存在' 
        });
      }
      
      // 检查是否是资源所有者
      if (resource[ownerField]?.toString() === req.user._id.toString()) {
        req.resource = resource;
        return next();
      }
      
      // 检查是否在同一组织
      if (resource.organizationId && req.user.organizationId) {
        if (resource.organizationId.toString() === req.user.organizationId.toString()) {
          req.resource = resource;
          return next();
        }
      }
      
      return res.status(403).json({ 
        success: false, 
        message: '无权访问此资源' 
      });
      
    } catch (error) {
      next(error);
    }
  };
};

/**
 * 检查组织访问
 */
const requireOrganizationAccess = async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ 
      success: false, 
      message: '需要登录' 
    });
  }
  
  const orgId = req.params.orgId || req.body.organizationId;
  
  // 超级管理员可访问所有组织
  if (req.user.role === 'superadmin') {
    return next();
  }
  
  // 检查是否属于该组织
  if (orgId && req.user.organizationId?.toString() !== orgId) {
    return res.status(403).json({ 
      success: false, 
      message: '无权访问此组织' 
    });
  }
  
  next();
};

/**
 * 检查团队成员身份
 */
const requireTeamMember = async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ 
      success: false, 
      message: '需要登录' 
    });
  }
  
  const teamId = req.params.teamId || req.body.teamId;
  
  // 超级管理员和组织管理员无需检查
  if (['superadmin', 'admin'].includes(req.user.role)) {
    return next();
  }
  
  try {
    const Team = require('../models/Team');
    const team = await Team.findById(teamId);
    
    if (!team) {
      return res.status(404).json({ 
        success: false, 
        message: '团队不存在' 
      });
    }
    
    const isMember = team.members.some(
      m => m.userId.toString() === req.user._id.toString()
    );
    
    if (!isMember) {
      return res.status(403).json({ 
        success: false, 
        message: '不是团队成员' 
      });
    }
    
    req.team = team;
    next();
    
  } catch (error) {
    next(error);
  }
};

module.exports = {
  requireRole,
  requirePermission,
  requireResourceAccess,
  requireOrganizationAccess,
  requireTeamMember,
  ROLE_HIERARCHY,
  PERMISSIONS
};