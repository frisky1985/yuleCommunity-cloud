/**
 * Admin API Routes
 * 管理员接口路由
 */

const express = require('express');
const router = express.Router();
const { verifyToken } = require('../middleware/auth');
const { requireRole, requirePermission } = require('../middleware/rbac');
const { auditLog } = require('../middleware/audit');
const Organization = require('../models/Organization');
const User = require('../models/User');
const Team = require('../models/Team');
const licenseService = require('../services/licenseService');
const auditService = require('../services/auditService');

// 应用中间件
router.use(verifyToken);
router.use(requireRole('admin', 'superadmin'));

/**
 * @route   GET /api/admin/dashboard
 * @desc    获取管理仪表板统计
 * @access  Admin
 */
router.get('/dashboard', async (req, res) => {
  try {
    const orgId = req.user.organizationId;
    
    // 获取统计数据
    const stats = await Promise.all([
      User.countDocuments({ organizationId: orgId }),
      Team.countDocuments({ organizationId: orgId }),
      User.countDocuments({ organizationId: orgId, isActive: true }),
      User.countDocuments({ organizationId: orgId, lastLoginAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } })
    ]);
    
    res.json({
      success: true,
      data: {
        totalUsers: stats[0],
        totalTeams: stats[1],
        activeUsers: stats[2],
        dailyActiveUsers: stats[3]
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/admin/users
 * @desc    获取组织用户列表
 * @access  Admin
 */
router.get('/users', requirePermission('user:read'), async (req, res) => {
  try {
    const { page = 1, limit = 20, search, role, isActive } = req.query;
    const orgId = req.user.organizationId;
    
    const query = { organizationId: orgId };
    if (search) {
      query.$or = [
        { username: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } }
      ];
    }
    if (role) query.role = role;
    if (isActive !== undefined) query.isActive = isActive === 'true';
    
    const users = await User.find(query)
      .select('-password')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));
    
    const total = await User.countDocuments(query);
    
    res.json({
      success: true,
      data: users,
      pagination: { page: parseInt(page), limit: parseInt(limit), total }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   PUT /api/admin/users/:id
 * @desc    更新用户信息
 * @access  Admin
 */
router.put('/users/:id', requirePermission('user:update'), auditLog('USER_UPDATE', { includeBody: true }), async (req, res) => {
  try {
    const { role, isActive, teamIds } = req.body;
    const orgId = req.user.organizationId;
    
    const user = await User.findOneAndUpdate(
      { _id: req.params.id, organizationId: orgId },
      { role, isActive, teamIds, updatedAt: new Date() },
      { new: true }
    ).select('-password');
    
    if (!user) {
      return res.status(404).json({ success: false, message: '用户不存在' });
    }
    
    res.json({ success: true, data: user });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   DELETE /api/admin/users/:id
 * @desc    禁用用户
 * @access  Admin
 */
router.delete('/users/:id', requirePermission('user:delete'), auditLog('USER_DELETE'), async (req, res) => {
  try {
    const orgId = req.user.organizationId;
    
    const user = await User.findOneAndUpdate(
      { _id: req.params.id, organizationId: orgId },
      { isActive: false, updatedAt: new Date() },
      { new: true }
    );
    
    if (!user) {
      return res.status(404).json({ success: false, message: '用户不存在' });
    }
    
    res.json({ success: true, message: '用户已禁用' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/admin/teams
 * @desc    获取团队列表
 * @access  Admin
 */
router.get('/teams', requirePermission('team:read'), async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const orgId = req.user.organizationId;
    
    const teams = await Team.find({ organizationId: orgId })
      .populate('members.userId', 'username email')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));
    
    const total = await Team.countDocuments({ organizationId: orgId });
    
    res.json({
      success: true,
      data: teams,
      pagination: { page: parseInt(page), limit: parseInt(limit), total }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   POST /api/admin/teams
 * @desc    创建团队
 * @access  Admin
 */
router.post('/teams', requirePermission('team:create'), auditLog('TEAM_CREATE', { includeBody: true }), async (req, res) => {
  try {
    const { name, description, memberIds } = req.body;
    const orgId = req.user.organizationId;
    
    // 检查团队数量限制
    const teamCount = await Team.countDocuments({ organizationId: orgId });
    const limits = await licenseService.getLimits(orgId);
    
    if (teamCount >= limits.maxTeams) {
      return res.status(403).json({ success: false, message: '已达到团队数量上限' });
    }
    
    const team = new Team({
      name,
      description,
      organizationId: orgId,
      members: memberIds?.map(id => ({ userId: id, role: 'member' })) || []
    });
    
    await team.save();
    await team.populate('members.userId', 'username email');
    
    res.status(201).json({ success: true, data: team });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   PUT /api/admin/teams/:id
 * @desc    更新团队信息
 * @access  Admin
 */
router.put('/teams/:id', requirePermission('team:update'), auditLog('TEAM_UPDATE', { includeBody: true }), async (req, res) => {
  try {
    const { name, description, members } = req.body;
    const orgId = req.user.organizationId;
    
    const team = await Team.findOneAndUpdate(
      { _id: req.params.id, organizationId: orgId },
      { name, description, members, updatedAt: new Date() },
      { new: true }
    ).populate('members.userId', 'username email');
    
    if (!team) {
      return res.status(404).json({ success: false, message: '团队不存在' });
    }
    
    res.json({ success: true, data: team });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   DELETE /api/admin/teams/:id
 * @desc    删除团队
 * @access  Admin
 */
router.delete('/teams/:id', requirePermission('team:delete'), auditLog('TEAM_DELETE'), async (req, res) => {
  try {
    const orgId = req.user.organizationId;
    
    const team = await Team.findOneAndDelete({ _id: req.params.id, organizationId: orgId });
    
    if (!team) {
      return res.status(404).json({ success: false, message: '团队不存在' });
    }
    
    res.json({ success: true, message: '团队已删除' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/admin/license
 * @desc    获取授权信息
 * @access  Admin
 */
router.get('/license', requirePermission('license:read'), async (req, res) => {
  try {
    const licenseInfo = await licenseService.getLicenseInfo(req.user.organizationId);
    res.json({ success: true, data: licenseInfo });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   POST /api/admin/license
 * @desc    更新授权码
 * @access  Superadmin
 */
router.post('/license', requireRole('superadmin'), auditLog('LICENSE_UPDATE', { includeBody: true }), async (req, res) => {
  try {
    const { licenseKey } = req.body;
    const result = await licenseService.activateLicense(licenseKey);
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/admin/settings
 * @desc    获取组织设置
 * @access  Admin
 */
router.get('/settings', requirePermission('config:read'), async (req, res) => {
  try {
    const orgId = req.user.organizationId;
    const org = await Organization.findById(orgId).select('settings');
    
    res.json({ success: true, data: org?.settings || {} });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   PUT /api/admin/settings
 * @desc    更新组织设置
 * @access  Admin
 */
router.put('/settings', requirePermission('config:update'), auditLog('CONFIG_UPDATE', { includeBody: true }), async (req, res) => {
  try {
    const orgId = req.user.organizationId;
    
    const org = await Organization.findByIdAndUpdate(
      orgId,
      { settings: req.body, updatedAt: new Date() },
      { new: true }
    ).select('settings');
    
    res.json({ success: true, data: org.settings });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;