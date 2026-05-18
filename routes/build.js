const express = require('express');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const { BuildJob, BuildStatus, CompilerType, TargetPlatform } = require('../models/BuildJob');
const { buildService } = require('../services/buildService');
const { addBuildJob } = require('../services/queueService');
const path = require('path');
const fs = require('fs-extra');

const router = express.Router();

/**
 * POST /api/build/jobs
 * 创建构建任务
 */
router.post('/jobs', async (req, res) => {
  try {
    const {
      userId,
      projectName,
      projectVersion,
      compiler,
      targetPlatform,
      buildType,
      configFiles,
      buildOptions
    } = req.body;
    
    // 参数验证
    if (!userId || !projectName || !compiler || !targetPlatform) {
      return res.status(400).json({
        error: '缺少必要参数',
        required: ['userId', 'projectName', 'compiler', 'targetPlatform']
      });
    }
    
    // 验证编译器类型
    if (!Object.values(CompilerType).includes(compiler)) {
      return res.status(400).json({
        error: '不支持的编译器',
        supported: Object.values(CompilerType)
      });
    }
    
    // 验证目标平台
    if (!Object.values(TargetPlatform).includes(targetPlatform)) {
      return res.status(400).json({
        error: '不支持的目标平台',
        supported: Object.values(TargetPlatform)
      });
    }
    
    // 创建构建任务
    const job = new BuildJob({
      jobId: uuidv4(),
      userId,
      projectName,
      projectVersion: projectVersion || '1.0.0',
      compiler,
      targetPlatform,
      buildType: buildType || 'debug',
      configFiles: configFiles || [],
      buildOptions: buildOptions || {},
      status: BuildStatus.PENDING,
      progress: 0,
      createdAt: new Date()
    });
    
    await job.save();
    
    // 添加到构建队列
    await addBuildJob(job);
    
    logger.info(`Build job created: ${job.jobId} for user ${userId}`);
    
    res.status(201).json({
      success: true,
      message: '构建任务已创建',
      data: {
        jobId: job.jobId,
        status: job.status,
        projectName: job.projectName,
        compiler: job.compiler,
        targetPlatform: job.targetPlatform,
        createdAt: job.createdAt,
        estimatedWaitTime: await estimateWaitTime()
      }
    });
  } catch (error) {
    logger.error('Create build job error:', error);
    res.status(500).json({ error: '创建构建任务失败', message: error.message });
  }
});

/**
 * GET /api/build/jobs/:id
 * 查询构建状态
 */
router.get('/jobs/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    const job = await BuildJob.findOne({ jobId: id });
    
    if (!job) {
      return res.status(404).json({ error: '构建任务不存在' });
    }
    
    // 计算预计剩余时间
    let estimatedRemaining = null;
    if (job.status === BuildStatus.BUILDING && job.startedAt) {
      const elapsed = Date.now() - job.startedAt.getTime();
      estimatedRemaining = Math.max(0, 300000 - elapsed); // 估计 5 分钟
    }
    
    res.json({
      success: true,
      data: {
        jobId: job.jobId,
        status: job.status,
        progress: job.progress,
        projectName: job.projectName,
        compiler: job.compiler,
        targetPlatform: job.targetPlatform,
        buildType: job.buildType,
        createdAt: job.createdAt,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
        duration: job.buildDuration,
        estimatedRemaining,
        result: job.status === BuildStatus.SUCCESS || job.status === BuildStatus.FAILED 
          ? {
              warnings: job.result.warnings,
              errors: job.result.errors,
              artifacts: job.result.artifacts.map(a => ({
                name: a.name,
                size: a.size,
                type: a.type
              }))
            }
          : null
      }
    });
  } catch (error) {
    logger.error('Get build job error:', error);
    res.status(500).json({ error: '查询构建状态失败' });
  }
});

/**
 * GET /api/build/jobs/:id/logs
 * 获取构建日志
 */
router.get('/jobs/:id/logs', async (req, res) => {
  try {
    const { id } = req.params;
    const { since = 0, level } = req.query;
    
    const job = await BuildJob.findOne({ jobId: id });
    
    if (!job) {
      return res.status(404).json({ error: '构建任务不存在' });
    }
    
    // 过滤日志
    let logs = job.logs;
    
    if (level) {
      logs = logs.filter(log => log.level === level);
    }
    
    if (parseInt(since) > 0) {
      const sinceDate = new Date(parseInt(since));
      logs = logs.filter(log => log.timestamp > sinceDate);
    }
    
    res.json({
      success: true,
      data: {
        jobId: job.jobId,
        status: job.status,
        logs: logs.map(log => ({
          timestamp: log.timestamp,
          level: log.level,
          message: log.message,
          source: log.source
        })),
        totalCount: logs.length,
        hasMore: false
      }
    });
  } catch (error) {
    logger.error('Get build logs error:', error);
    res.status(500).json({ error: '获取构建日志失败' });
  }
});

/**
 * GET /api/build/jobs/:id/download
 * 下载构建产物
 */
router.get('/jobs/:id/download', async (req, res) => {
  try {
    const { id } = req.params;
    const { artifact } = req.query;
    
    const job = await BuildJob.findOne({ jobId: id });
    
    if (!job) {
      return res.status(404).json({ error: '构建任务不存在' });
    }
    
    if (job.status !== BuildStatus.SUCCESS) {
      return res.status(400).json({ 
        error: '构建未完成',
        status: job.status
      });
    }
    
    // 如果指定了具体产物
    if (artifact) {
      const targetArtifact = job.result.artifacts.find(a => a.name === artifact);
      if (!targetArtifact) {
        return res.status(404).json({ error: '指定的产物不存在' });
      }
      
      const filePath = targetArtifact.path;
      if (!await fs.pathExists(filePath)) {
        return res.status(404).json({ error: '文件不存在' });
      }
      
      res.setHeader('Content-Disposition', `attachment; filename="${targetArtifact.name}"`);
      res.setHeader('Content-Type', 'application/octet-stream');
      return res.sendFile(path.resolve(filePath));
    }
    
    // 下载所有产物为 zip
    const archiver = require('archiver');
    const archive = archiver('zip', { zlib: { level: 9 } });
    
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${job.projectName}-build-${id}.zip"`);
    
    archive.on('error', (err) => {
      throw err;
    });
    
    archive.pipe(res);
    
    for (const artifact of job.result.artifacts) {
      if (await fs.pathExists(artifact.path)) {
        archive.file(artifact.path, { name: artifact.name });
      }
    }
    
    await archive.finalize();
    
    logger.info(`Build artifacts downloaded: ${id}`);
  } catch (error) {
    logger.error('Download artifacts error:', error);
    res.status(500).json({ error: '下载构建产物失败' });
  }
});

/**
 * POST /api/build/jobs/:id/cancel
 * 取消构建任务
 */
router.post('/jobs/:id/cancel', async (req, res) => {
  try {
    const { id } = req.params;
    
    const job = await BuildJob.findOne({ jobId: id });
    
    if (!job) {
      return res.status(404).json({ error: '构建任务不存在' });
    }
    
    if (![BuildStatus.PENDING, BuildStatus.QUEUED, BuildStatus.BUILDING].includes(job.status)) {
      return res.status(400).json({ 
        error: '任务无法取消',
        status: job.status
      });
    }
    
    // 如果正在构建，需要停止 Docker 容器
    if (job.status === BuildStatus.BUILDING && job.docker.containerId) {
      const { stopContainer } = require('../services/dockerService');
      await stopContainer(job.docker.containerId);
    }
    
    await job.updateStatus(BuildStatus.CANCELLED);
    
    logger.info(`Build job cancelled: ${id}`);
    
    res.json({
      success: true,
      message: '构建任务已取消',
      data: { jobId: id, status: BuildStatus.CANCELLED }
    });
  } catch (error) {
    logger.error('Cancel build job error:', error);
    res.status(500).json({ error: '取消构建任务失败' });
  }
});

/**
 * GET /api/build/compilers
 * 获取支持的编译器列表
 */
router.get('/compilers', (req, res) => {
  res.json({
    success: true,
    data: [
      { id: 'gcc-arm', name: 'GCC ARM', version: '11.3.1', description: 'GNU Arm Embedded Toolchain' },
      { id: 'iar', name: 'IAR Embedded Workbench', version: '9.30', description: 'IAR C/C++ Compiler' },
      { id: 'green-hills', name: 'Green Hills', version: '2023.1', description: 'Green Hills Optimizing Compiler' }
    ]
  });
});

/**
 * GET /api/build/platforms
 * 获取支持的目标平台列表
 */
router.get('/platforms', (req, res) => {
  res.json({
    success: true,
    data: [
      { id: 'i.MX8', name: 'NXP i.MX8', manufacturer: 'NXP', architecture: 'ARM Cortex-A72/A53' },
      { id: 'S32K', name: 'NXP S32K', manufacturer: 'NXP', architecture: 'ARM Cortex-M4/M7' },
      { id: 'TC3xx', name: 'Infineon AURIX TC3xx', manufacturer: 'Infineon', architecture: 'TriCore' },
      { id: 'RH850', name: 'Renesas RH850', manufacturer: 'Renesas', architecture: 'V850' }
    ]
  });
});

// 估计等待时间
async function estimateWaitTime() {
  const queuedJobs = await BuildJob.countDocuments({ 
    status: { $in: [BuildStatus.PENDING, BuildStatus.QUEUED] }
  });
  
  // 假设每个构建平均 5 分钟
  const estimatedMinutes = Math.ceil(queuedJobs * 5 / 2); // 假设同时2个并行构建
  return estimatedMinutes;
}

module.exports = router;