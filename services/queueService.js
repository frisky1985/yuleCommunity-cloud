const Queue = require('bull');
const logger = require('../utils/logger');
const { BuildJob, BuildStatus } = require('../models/BuildJob');
const { buildService } = require('./buildService');
const { dockerService } = require('./dockerService');
const path = require('path');

// Redis 连接配置
const redisConfig = {
  port: process.env.REDIS_PORT || 6379,
  host: process.env.REDIS_HOST || 'localhost',
  password: process.env.REDIS_PASSWORD
};

// 构建任务队列
let buildQueue = null;

// 并行构建限制
const MAX_CONCURRENT_BUILDS = parseInt(process.env.MAX_CONCURRENT_BUILDS) || 2;

/**
 * 初始化任务队列服务
 */
async function initQueueService() {
  try {
    buildQueue = new Queue('build-queue', {
      redis: redisConfig,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5000
        },
        removeOnComplete: 100,
        removeOnFail: 50
      }
    });

    // 设置队列处理器
    buildQueue.process('build-job', MAX_CONCURRENT_BUILDS, processBuildJob);

    // 监听队列事件
    buildQueue.on('completed', (job, result) => {
      logger.info(`Job ${job.id} completed successfully`, result);
    });

    buildQueue.on('failed', (job, err) => {
      logger.error(`Job ${job.id} failed:`, err);
    });

    buildQueue.on('stalled', (job) => {
      logger.warn(`Job ${job.id} stalled`);
    });

    buildQueue.on('waiting', (jobId) => {
      logger.info(`Job ${jobId} is waiting`);
    });

    buildQueue.on('active', (job) => {
      logger.info(`Job ${job.id} is now active`);
    });

    logger.info('Queue service initialized successfully');
    return true;
  } catch (error) {
    logger.error('Failed to initialize queue service:', error);
    throw error;
  }
}

/**
 * 添加构建任务到队列
 */
async function addBuildJob(job) {
  try {
    if (!buildQueue) {
      throw new Error('Queue not initialized');
    }

    // 更新任务状态为队列中
    await job.updateStatus(BuildStatus.QUEUED);

    // 添加到队列
    const queueJob = await buildQueue.add('build-job', {
      jobId: job.jobId,
      userId: job.userId,
      projectName: job.projectName
    }, {
      jobId: job.jobId,
      priority: getJobPriority(job)
    });

    logger.info(`Build job ${job.jobId} added to queue with ID ${queueJob.id}`);
    
    return queueJob;
  } catch (error) {
    logger.error(`Failed to add build job ${job.jobId} to queue:`, error);
    throw error;
  }
}

/**
 * 处理构建任务
 */
async function processBuildJob(job) {
  const { jobId } = job.data;
  
  try {
    logger.info(`Processing build job: ${jobId}`);

    // 获取任务详情
    const buildJob = await BuildJob.findOne({ jobId });
    
    if (!buildJob) {
      throw new Error(`Build job not found: ${jobId}`);
    }

    if (buildJob.status === BuildStatus.CANCELLED) {
      logger.info(`Job ${jobId} was cancelled, skipping`);
      return { success: false, reason: 'cancelled' };
    }

    // 更新任务状态
    await buildJob.updateStatus(BuildStatus.BUILDING, 0);

    // 获取构建目录
    const buildDir = path.join(process.env.BUILD_OUTPUT_DIR || './builds', jobId);

    // 检查是否使用 Docker 构建
    const useDocker = process.env.USE_DOCKER !== 'false';
    
    if (useDocker) {
      // Docker 构建
      const result = await dockerService.runBuild(buildJob, buildDir);
      
      if (result.success) {
        // 处理构建产物
        await processDockerBuildArtifacts(buildJob, buildDir);
        await buildJob.updateStatus(BuildStatus.SUCCESS, 100);
      } else {
        throw new Error(`Docker build failed with exit code ${result.exitCode}`);
      }
    } else {
      // 本地构建
      await buildService.executeBuild(buildJob);
    }

    return { success: true, jobId };

  } catch (error) {
    logger.error(`Build job ${jobId} failed:`, error);
    
    // 更新任务失败状态
    const buildJob = await BuildJob.findOne({ jobId });
    if (buildJob) {
      await buildJob.updateStatus(BuildStatus.FAILED);
      await buildJob.addLog('error', error.message);
    }
    
    throw error;
  }
}

/**
 * 处理 Docker 构建产物
 */
async function processDockerBuildArtifacts(job, buildDir) {
  try {
    const outputDir = path.join(buildDir, 'output');
    const fs = require('fs-extra');
    
    if (await fs.pathExists(outputDir)) {
      const files = await fs.readdir(outputDir);
      const artifacts = [];
      
      for (const file of files) {
        const filePath = path.join(outputDir, file);
        const stats = await fs.stat(filePath);
        
        if (stats.isFile()) {
          artifacts.push({
            name: file,
            path: filePath,
            size: stats.size,
            type: path.extname(file).slice(1)
          });
        }
      }
      
      job.result.artifacts = artifacts;
      await job.save();
      
      logger.info(`Processed ${artifacts.length} artifacts for job ${job.jobId}`);
    }
  } catch (error) {
    logger.error(`Failed to process artifacts for job ${job.jobId}:`, error);
  }
}

/**
 * 获取任务优先级
 */
function getJobPriority(job) {
  // 根据用户订阅计划设置优先级
  // 默认为 5，数字越小优先级越高
  const priorityMap = {
    'premium': 1,
    'pro': 2,
    'basic': 3,
    'free': 5
  };
  
  // TODO: 从用户配置中获取订阅类型
  return priorityMap['free'] || 5;
}

/**
 * 获取队列统计信息
 */
async function getQueueStats() {
  if (!buildQueue) {
    return null;
  }

  const [waiting, active, completed, failed] = await Promise.all([
    buildQueue.getWaitingCount(),
    buildQueue.getActiveCount(),
    buildQueue.getCompletedCount(),
    buildQueue.getFailedCount()
  ]);

  return {
    waiting,
    active,
    completed,
    failed,
    total: waiting + active
  };
}

/**
 * 清空队列
 */
async function cleanQueue() {
  if (!buildQueue) {
    return false;
  }

  try {
    await buildQueue.clean(0, 'completed');
    await buildQueue.clean(0, 'failed');
    logger.info('Queue cleaned');
    return true;
  } catch (error) {
    logger.error('Failed to clean queue:', error);
    return false;
  }
}

/**
 * 关闭队列服务
 */
async function closeQueueService() {
  if (buildQueue) {
    await buildQueue.close();
    buildQueue = null;
    logger.info('Queue service closed');
  }
}

module.exports = {
  initQueueService,
  addBuildJob,
  getQueueStats,
  cleanQueue,
  closeQueueService,
  buildQueue: () => buildQueue
};