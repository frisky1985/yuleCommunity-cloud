/**
 * Authentication Middleware
 * 认证中间件 - 支持本地、LDAP、SSO认证
 */

const jwt = require('jsonwebtoken');
const redis = require('../utils/redis');
const User = require('../models/User');
const { verifyLicense } = require('../services/licenseService');
const enterpriseConfig = require('../config/enterprise');

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

/**
 * JWT Token验证
 */
const verifyToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ 
        success: false, 
        message: '未提供认证令牌' 
      });
    }
    
    const token = authHeader.substring(7);
    
    // 检查是否在黑名单中
    const isBlacklisted = await redis.get(`blacklist:${token}`);
    if (isBlacklisted) {
      return res.status(401).json({ 
        success: false, 
        message: '令牌已失效' 
      });
    }
    
    // 验证token
    const decoded = jwt.verify(token, JWT_SECRET);
    
    // 检查用户是否存在
    const user = await User.findById(decoded.userId);
    if (!user || !user.isActive) {
      return res.status(401).json({ 
        success: false, 
        message: '用户不存在或已禁用' 
      });
    }
    
    // 检查组织状态
    if (user.organizationId) {
      const Organization = require('../models/Organization');
      const org = await Organization.findById(user.organizationId);
      if (!org || !org.isActive) {
        return res.status(403).json({ 
          success: false, 
          message: '组织已被禁用' 
        });
      }
    }
    
    req.user = user;
    req.token = token;
    next();
    
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ 
        success: false, 
        message: '令牌已过期' 
      });
    }
    return res.status(401).json({ 
      success: false, 
      message: '认证失败' 
    });
  }
};

/**
 * 可选认证 - 未登录也可访问
 */
const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      const decoded = jwt.verify(token, JWT_SECRET);
      const user = await User.findById(decoded.userId);
      if (user && user.isActive) {
        req.user = user;
        req.token = token;
      }
    }
  } catch (error) {
    // 忽略错误，允许匿名访问
  }
  next();
};

/**
 * API Key认证
 */
const verifyApiKey = async (req, res, next) => {
  try {
    const apiKey = req.headers['x-api-key'] || req.query.apiKey;
    
    if (!apiKey) {
      return res.status(401).json({ 
        success: false, 
        message: '未提供API Key' 
      });
    }
    
    // 检查API Key有效性
    const apiKeyData = await redis.get(`apikey:${apiKey}`);
    if (!apiKeyData) {
      return res.status(401).json({ 
        success: false, 
        message: '无效的API Key' 
      });
    }
    
    const keyData = JSON.parse(apiKeyData);
    if (!keyData.isActive) {
      return res.status(401).json({ 
        success: false, 
        message: 'API Key已被禁用' 
      });
    }
    
    // 记录API使用
    await redis.incr(`apikey:usage:${apiKey}`);
    await redis.expire(`apikey:usage:${apiKey}`, 86400);
    
    req.apiKey = keyData;
    next();
    
  } catch (error) {
    next(error);
  }
};

/**
 * MFA验证
 */
const requireMFA = async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ 
      success: false, 
      message: '需要先登录' 
    });
  }
  
  if (enterpriseConfig.security.requireMFA && !req.user.mfaVerified) {
    return res.status(403).json({ 
      success: false, 
      message: '需要多因素认证',
      requireMFA: true 
    });
  }
  
  next();
};

/**
 * License验证
 */
const requireLicense = async (req, res, next) => {
  try {
    const licenseStatus = await verifyLicense();
    if (!licenseStatus.valid) {
      return res.status(403).json({ 
        success: false, 
        message: 'License无效或已过期',
        licenseStatus 
      });
    }
    next();
  } catch (error) {
    next(error);
  }
};

module.exports = {
  verifyToken,
  optionalAuth,
  verifyApiKey,
  requireMFA,
  requireLicense
};