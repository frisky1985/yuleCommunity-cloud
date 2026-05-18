const express = require('express');
const logger = require('../utils/logger');
const { BuildJob, BuildStatus } = require('../models/BuildJob');

const router = express.Router();

/**
 * GET /api/jobs
 * 获取构建任务列表
 */
router.get('/', async (req, res) => {
  try {
    const { 
      userId, 
      status, 
      compiler, 
      targetPlatform,
      page = 1, 
      limit = 20,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;
    
    // 构建查询条件
    const query = {};
    
    if (userId) {
      query.userId = userId;
    }
    
    if (status) {
      const statuses = status.split(',');
      query.status = { $in: statuses };
    }
    
    if (compiler) {
      query.compiler = compiler;
    }
    
    if (targetPlatform) {
      query.targetPlatform = targetPlatform;
    }
    
    // 分页计算
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const pageSize = Math.min(parseInt(limit), 100);
    
    // 排序
    const sort = {};
    sort[sortBy] = sortOrder === 'asc' ? 1 : -1;
    
    // 执行查询
    const [jobs, totalCount] = await Promise.all([
      BuildJob.find(query)
        .sort(sort)
        .skip(skip)
        .limit(pageSize)
        .select('-logs') // 排除日志字段以提高性能
        .exec(),
      BuildJob.countDocuments(query)
    ]);
    
    // 格式化结果
    const formattedJobs = jobs.map(job => ({
      jobId: job.jobId,
      projectName: job.projectName,
      projectVersion: job.projectVersion,
      status: job.status,
      progress: job.progress,
      compiler: job.compiler,
      targetPlatform: job.targetPlatform,
      buildType: job.buildType,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
      duration: job.buildDuration,
      hasArtifacts: job.result && job.result.artifacts && job.result.artifacts.length > 0
    }));
    
    res.json({
      success: true,
      data: {
        jobs: formattedJobs,
        pagination: {
          page: parseInt(page),
          limit: pageSize,
          totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
          hasNext: skip + jobs.length < totalCount,
          hasPrev: parseInt(page) > 1
        }
      }
    });
  } catch (error) {
    logger.error('Get jobs list error:', error);
    res.status(500).json({ error: '获取任务列表失败' });
  }
});

/**
 * GET /api/jobs/stats
 * 获取构建统计信息
 */
router.get('/stats', async (req, res) => {
  try {
    const { userId, days = 7 } = req.query;
    
    const dateFrom = new Date();
    dateFrom.setDate(dateFrom.getDate() - parseInt(days));
    
    const matchStage = {
      createdAt: { $gte: dateFrom }
    };
    
    if (userId) {
      matchStage.userId = userId;
    }
    
    // 聚合统计
    const stats = await BuildJob.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: null,
          totalBuilds: { $sum: 1 },
          successfulBuilds: {
            $sum: { $cond: [{ $eq: ['$status', BuildStatus.SUCCESS] }, 1, 0] }
          },
          failedBuilds: {
            $sum: { $cond: [{ $eq: ['$status', BuildStatus.FAILED] }, 1, 0] }
          },
          cancelledBuilds: {
            $sum: { $cond: [{ $eq: ['$status', BuildStatus.CANCELLED] }, 1, 0] }
          },
          avgDuration: {
            $avg: {
              $cond: [
                { $and: ['$completedAt', '$startedAt'] },
                { $subtract: ['$completedAt', '$startedAt'] },
                null
              ]
            }
          }
        }
      }
    ]);
    
    // 按状态统计
    const statusStats = await BuildJob.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 }
        }
      }
    ]);
    
    // 按编译器统计
    const compilerStats = await BuildJob.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: '$compiler',
          count: { $sum: 1 },
          successCount: {
            $sum: { $cond: [{ $eq: ['$status', BuildStatus.SUCCESS] }, 1, 0] }
          }
        }
      }
    ]);
    
    // 按平台统计
    const platformStats = await BuildJob.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: '$targetPlatform',
          count: { $sum: 1 }
        }
      }
    ]);
    
    // 每日统计
    const dailyStats = await BuildJob.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: {
            $dateToString: { format: '%Y-%m-%d', date: '$createdAt' }
          },
          count: { $sum: 1 },
          success: {
            $sum: { $cond: [{ $eq: ['$status', BuildStatus.SUCCESS] }, 1, 0] }
          }
        }
      },
      { $sort: { _id: 1 } }
    ]);
    
    const summary = stats[0] || {
      totalBuilds: 0,
      successfulBuilds: 0,
      failedBuilds: 0,
      cancelledBuilds: 0,
      avgDuration: 0
    };
    
    res.json({
      success: true,
      data: {
        summary: {
          ...summary,
          successRate: summary.totalBuilds > 0 
            ? ((summary.successfulBuilds / summary.totalBuilds) * 100).toFixed(2) 
            : 0
        },
        byStatus: statusStats.reduce((acc, item) => {
          acc[item._id] = item.count;
          return acc;
        }, {}),
        byCompiler: compilerStats.map(item => ({
          compiler: item._id,
          count: item.count,
          successRate: item.count > 0 
            ? ((item.successCount / item.count) * 100).toFixed(2)
            : 0
        })),
        byPlatform: platformStats.map(item => ({
          platform: item._id,
          count: item.count
        })),
        daily: dailyStats.map(item => ({
          date: item._id,
          total: item.count,
          success: item.success
        }))
      }
    });
  } catch (error) {
    logger.error('Get job stats error:', error);
    res.status(500).json({ error: '获取统计信息失败' });
  }
});

/**
 * DELETE /api/jobs/:id
 * 删除构建任务
 */
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    const job = await BuildJob.findOne({ jobId: id });
    
    if (!job) {
      return res.status(404).json({ error: '构建任务不存在' });
    }
    
    // 如果任务正在进行，不能删除
    if (job.status === BuildStatus.BUILDING) {
      return res.status(400).json({ 
        error: '无法删除正在构建中的任务',
        status: job.status
      });
    }
    
    await BuildJob.deleteOne({ jobId: id });
    
    logger.info(`Build job deleted: ${id}`);
    
    res.json({
      success: true,
      message: '构建任务已删除',
      data: { jobId: id }
    });
  } catch (error) {
    logger.error('Delete job error:', error);
    res.status(500).json({ error: '删除构建任务失败' });
  }
});

/**
 * POST /api/jobs/cleanup
 * 清理旧任务
 */
router.post('/cleanup', async (req, res) => {
  try {
    const { days = 30, status } = req.body;
    
    const dateThreshold = new Date();
    dateThreshold.setDate(dateThreshold.getDate() - parseInt(days));
    
    const query = {
      createdAt: { $lt: dateThreshold }
    };
    
    if (status) {
      query.status = { $in: status.split(',') };
    }
    
    const result = await BuildJob.deleteMany(query);
    
    logger.info(`Cleaned up ${result.deletedCount} old build jobs`);
    
    res.json({
      success: true,
      message: `已清理 ${result.deletedCount} 个旧构建任务`,
      data: { deletedCount: result.deletedCount }
    });
  } catch (error) {
    logger.error('Cleanup jobs error:', error);
    res.status(500).json({ error: '清理任务失败' });
  }
});

module.exports = router;