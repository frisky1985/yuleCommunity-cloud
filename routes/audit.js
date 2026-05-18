/**
 * Audit API Routes
 * 审计日志接口路由
 */

const express = require('express');
const router = express.Router();
const { verifyToken } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const { auditQueryLimiter } = require('../middleware/rateLimit');
const auditService = require('../services/auditService');
const AuditLog = require('../models/AuditLog');

// 应用中间件
router.use(verifyToken);
router.use(requirePermission('audit:read'));
router.use(auditQueryLimiter);

/**
 * @route   GET /api/audit/logs
 * @desc    查询审计日志
 * @access  Admin
 */
router.get('/logs', async (req, res) => {
  try {
    const {
      page = 1,
      limit = 50,
      startDate,
      endDate,
      action,
      userId,
      username,
      ip,
      status,
      search
    } = req.query;
    
    // 构建查询条件
    const query = {};
    
    // 非超级管理员只能查看本组织日志
    if (req.user.role !== 'superadmin') {
      query.organizationId = req.user.organizationId;
    }
    
    // 时间范围
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }
    
    // 操作类型
    if (action) query.action = action;
    
    // 用户ID
    if (userId) query.userId = userId;
    
    // 用户名
    if (username) query.username = { $regex: username, $options: 'i' };
    
    // IP地址
    if (ip) query.ip = { $regex: ip, $options: 'i' };
    
    // 状态
    if (status !== undefined) query.success = status === 'success';
    
    // 搜索关键词
    if (search) {
      query.$or = [
        { action: { $regex: search, $options: 'i' } },
        { username: { $regex: search, $options: 'i' } },
        { path: { $regex: search, $options: 'i' } }
      ];
    }
    
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    const [logs, total] = await Promise.all([
      AuditLog.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
      AuditLog.countDocuments(query)
    ]);
    
    res.json({
      success: true,
      data: logs,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/audit/logs/:id
 * @desc    获取单条日志详情
 * @access  Admin
 */
router.get('/logs/:id', async (req, res) => {
  try {
    const query = { _id: req.params.id };
    
    // 非超级管理员只能查看本组织日志
    if (req.user.role !== 'superadmin') {
      query.organizationId = req.user.organizationId;
    }
    
    const log = await AuditLog.findOne(query);
    
    if (!log) {
      return res.status(404).json({ success: false, message: '日志记录不存在' });
    }
    
    res.json({ success: true, data: log });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/audit/stats
 * @desc    获取审计统计
 * @access  Admin
 */
router.get('/stats', async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const orgId = req.user.organizationId;
    const isSuperadmin = req.user.role === 'superadmin';
    
    const query = {};
    if (!isSuperadmin) query.organizationId = orgId;
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }
    
    // 计算时间范围（默认30天）
    const start = startDate ? new Date(startDate) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const end = endDate ? new Date(endDate) : new Date();
    
    const stats = await Promise.all([
      // 总日志数
      AuditLog.countDocuments(query),
      // 成功操作数
      AuditLog.countDocuments({ ...query, success: true }),
      // 失败操作数
      AuditLog.countDocuments({ ...query, success: false }),
      // 今日日志数
      AuditLog.countDocuments({ ...query, createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } }),
      // 按操作类型分组
      AuditLog.aggregate([
        { $match: query },
        { $group: { _id: '$action', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 10 }
      ]),
      // 按用户分组
      AuditLog.aggregate([
        { $match: query },
        { $group: { _id: '$username', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 10 }
      ]),
      // 每日趋势
      AuditLog.aggregate([
        { $match: { ...query, createdAt: { $gte: start, $lte: end } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            count: { $sum: 1 }
          }
        },
        { $sort: { _id: 1 } }
      ])
    ]);
    
    res.json({
      success: true,
      data: {
        totalLogs: stats[0],
        successfulOperations: stats[1],
        failedOperations: stats[2],
        todayLogs: stats[3],
        topActions: stats[4].map(item => ({ action: item._id, count: item.count })),
        topUsers: stats[5].map(item => ({ username: item._id, count: item.count })),
        dailyTrend: stats[6].map(item => ({ date: item._id, count: item.count }))
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/audit/export
 * @desc    导出审计日志
 * @access  Admin
 */
router.get('/export', requirePermission('audit:export'), async (req, res) => {
  try {
    const { format = 'json', startDate, endDate } = req.query;
    const orgId = req.user.organizationId;
    const isSuperadmin = req.user.role === 'superadmin';
    
    const query = {};
    if (!isSuperadmin) query.organizationId = orgId;
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }
    
    const logs = await AuditLog.find(query).sort({ createdAt: -1 }).lean();
    
    const timestamp = new Date().toISOString().split('T')[0];
    
    switch (format) {
      case 'csv':
        const csv = auditService.exportToCSV(logs);
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="audit-log-${timestamp}.csv"`);
        res.send(csv);
        break;
        
      case 'json':
      default:
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="audit-log-${timestamp}.json"`);
        res.json(logs);
        break;
    }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   GET /api/audit/actions
 * @desc    获取所有操作类型列表
 * @access  Admin
 */
router.get('/actions', async (req, res) => {
  try {
    const orgId = req.user.organizationId;
    const isSuperadmin = req.user.role === 'superadmin';
    
    const query = {};
    if (!isSuperadmin) query.organizationId = orgId;
    
    const actions = await AuditLog.distinct('action', query);
    
    res.json({
      success: true,
      data: actions.sort()
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * @route   POST /api/audit/cleanup
 * @desc    清理旧日志（仅超级管理员）
 * @access  Superadmin
 */
router.post('/cleanup', async (req, res) => {
  try {
    const { days = 365 } = req.body;
    const cutoffDate = new Date(Date.now() - parseInt(days) * 24 * 60 * 60 * 1000);
    
    const result = await AuditLog.deleteMany({
      createdAt: { $lt: cutoffDate }
    });
    
    res.json({
      success: true,
      data: {
        deletedCount: result.deletedCount,
        cutoffDate
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;