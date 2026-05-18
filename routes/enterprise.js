/**
 * Enterprise API Routes
 * 企业版特有接口路由
 */

const express = require('express');
const router = express.Router();
const { verifyToken } = require('../middleware/auth');
const { requireRole, requirePermission, requireOrganizationAccess } = require('../middleware/rbac');
const { auditLog } = require('../middleware/audit');
const ldapService = require('../services/ldapService');
const ssoService = require('../services/ssoService');
const Organization = require('../models/Organization');
const User = require('../models/User');

// 应用中间件
router.use(verifyToken);

/**
 * @route   GET /api/enterprise/profile
 * @desc    获取企业版用户资料
 * @access  Private
 */
router.get('/profile', async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .select('-password')
      .populate('organizationId', 'name settings');
    
    res.json({
      success: true,
      data: {
        ...user.toObject(),
        features: {
          ldap: user.ldapEnabled || false,
          sso: user.ssoEnabled || false,
          mfa: user.mfaEnabled || false
        }
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   POST /api/enterprise/ldap/sync
 * @desc    手动触发LDAP同步
 * @access  Admin
 */
router.post('/ldap/sync', requirePermission('system:admin'), auditLog('LDAP_SYNC'), async (req, res) => {
  try {
    const result = await ldapService.syncUsers();
    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/enterprise/ldap/users
 * @desc    获取LDAP用户列表
 * @access  Admin
 */
router.get('/ldap/users', requirePermission('system:admin'), async (req, res) => {
  try {
    const { search } = req.query;
    const users = await ldapService.searchUsers(search);
    res.json({ success: true, data: users });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   POST /api/enterprise/ldap/test
 * @desc    测试LDAP连接
 * @access  Admin
 */
router.post('/ldap/test', requirePermission('system:admin'), async (req, res) => {
  try {
    const result = await ldapService.testConnection(req.body.config);
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/enterprise/sso/config
 * @desc    获取SSO配置
 * @access  Admin
 */
router.get('/sso/config', requirePermission('system:admin'), async (req, res) => {
  try {
    const orgId = req.user.organizationId;
    const org = await Organization.findById(orgId).select('ssoConfig');
    
    // 隐藏敏感信息
    const config = org?.ssoConfig ? { ...org.ssoConfig } : {};
    if (config.clientSecret) config.clientSecret = '***REDACTED***';
    
    res.json({ success: true, data: config });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   PUT /api/enterprise/sso/config
 * @desc    更新SSO配置
 * @access  Admin
 */
router.put('/sso/config', requirePermission('system:admin'), auditLog('SSO_CONFIG_UPDATE', { includeBody: true }), async (req, res) => {
  try {
    const orgId = req.user.organizationId;
    
    // 清理敏感字段
    const config = { ...req.body };
    delete config._id;
    delete config.createdAt;
    
    const org = await Organization.findByIdAndUpdate(
      orgId,
      { ssoConfig: config, updatedAt: new Date() },
      { new: true }
    ).select('ssoConfig');
    
    res.json({ success: true, data: org.ssoConfig });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   POST /api/enterprise/sso/test
 * @desc    测试SSO配置
 * @access  Admin
 */
router.post('/sso/test', requirePermission('system:admin'), async (req, res) => {
  try {
    const result = await ssoService.testConnection(req.body.config);
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/enterprise/organizations
 * @desc    获取组织列表（仅超级管理员）
 * @access  Superadmin
 */
router.get('/organizations', requireRole('superadmin'), async (req, res) => {
  try {
    const { page = 1, limit = 20, search } = req.query;
    
    const query = {};
    if (search) {
      query.name = { $regex: search, $options: 'i' };
    }
    
    const organizations = await Organization.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));
    
    const total = await Organization.countDocuments(query);
    
    res.json({
      success: true,
      data: organizations,
      pagination: { page: parseInt(page), limit: parseInt(limit), total }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   POST /api/enterprise/organizations
 * @desc    创建组织（仅超级管理员）
 * @access  Superadmin
 */
router.post('/organizations', requireRole('superadmin'), auditLog('ORG_CREATE', { includeBody: true }), async (req, res) => {
  try {
    const { name, description, adminEmail, licenseKey } = req.body;
    
    // 创建组织
    const organization = new Organization({
      name,
      description,
      licenseKey,
      status: 'active'
    });
    
    await organization.save();
    
    // 创建管理员账号
    if (adminEmail) {
      const adminUser = new User({
        email: adminEmail,
        username: adminEmail.split('@')[0],
        role: 'admin',
        organizationId: organization._id,
        isActive: true
      });
      await adminUser.save();
    }
    
    res.status(201).json({ success: true, data: organization });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/enterprise/organizations/:id
 * @desc    获取组织详情
 * @access  Admin
 */
router.get('/organizations/:id', requireOrganizationAccess, async (req, res) => {
  try {
    const organization = await Organization.findById(req.params.id);
    
    if (!organization) {
      return res.status(404).json({ success: false, message: '组织不存在' });
    }
    
    // 获取统计
    const stats = await Promise.all([
      User.countDocuments({ organizationId: organization._id }),
      User.countDocuments({ organizationId: organization._id, isActive: true })
    ]);
    
    res.json({
      success: true,
      data: {
        ...organization.toObject(),
        stats: {
          totalUsers: stats[0],
          activeUsers: stats[1]
        }
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   PUT /api/enterprise/organizations/:id
 * @desc    更新组织信息
 * @access  Admin
 */
router.put('/organizations/:id', requireOrganizationAccess, requirePermission('org:update'), auditLog('ORG_UPDATE', { includeBody: true }), async (req, res) => {
  try {
    const { name, description, settings } = req.body;
    
    const organization = await Organization.findByIdAndUpdate(
      req.params.id,
      { name, description, settings, updatedAt: new Date() },
      { new: true }
    );
    
    if (!organization) {
      return res.status(404).json({ success: false, message: '组织不存在' });
    }
    
    res.json({ success: true, data: organization });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   POST /api/enterprise/organizations/:id/suspend
 * @desc    暂停组织（仅超级管理员）
 * @access  Superadmin
 */
router.post('/organizations/:id/suspend', requireRole('superadmin'), auditLog('ORG_SUSPEND'), async (req, res) => {
  try {
    const organization = await Organization.findByIdAndUpdate(
      req.params.id,
      { status: 'suspended', updatedAt: new Date() },
      { new: true }
    );
    
    if (!organization) {
      return res.status(404).json({ success: false, message: '组织不存在' });
    }
    
    res.json({ success: true, message: '组织已暂停' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/enterprise/stats
 * @desc    获取企业统计信息
 * @access  Admin
 */
router.get('/stats', requirePermission('org:read'), async (req, res) => {
  try {
    const orgId = req.user.organizationId;
    
    const stats = await Promise.all([
      User.countDocuments({ organizationId: orgId }),
      User.countDocuments({ organizationId: orgId, isActive: true }),
      User.countDocuments({ organizationId: orgId, lastLoginAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } }),
      User.countDocuments({ organizationId: orgId, createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } })
    ]);
    
    res.json({
      success: true,
      data: {
        totalUsers: stats[0],
        activeUsers: stats[1],
        weeklyActiveUsers: stats[2],
        newUsersThisMonth: stats[3]
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;