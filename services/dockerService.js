const Docker = require('dockerode');
const path = require('path');
const fs = require('fs-extra');
const logger = require('../utils/logger');

// Docker 配置
const dockerConfig = {
  socketPath: process.env.DOCKER_SOCKET || '/var/run/docker.sock',
  host: process.env.DOCKER_HOST,
  port: process.env.DOCKER_PORT,
  protocol: 'http'
};

// 创建 Docker 实例
const docker = new Docker(dockerConfig.host ? {
  host: dockerConfig.host,
  port: dockerConfig.port,
  protocol: dockerConfig.protocol
} : {
  socketPath: dockerConfig.socketPath
});

/**
 * Docker 服务
 * 管理构建容器的创建、运行和清理
 */
class DockerService {
  constructor() {
    this.containers = new Map();
    this.images = {
      'gcc-arm': 'yulecommunity/builder:gcc-arm',
      'iar': 'yulecommunity/builder:iar',
      'green-hills': 'yulecommunity/builder:green-hills',
      'default': 'yulecommunity/builder:latest'
    };
  }

  /**
   * 检查 Docker 连接
   */
  async checkConnection() {
    try {
      await docker.ping();
      logger.info('Docker connection established');
      return true;
    } catch (error) {
      logger.error('Docker connection failed:', error);
      return false;
    }
  }

  /**
   * 创建构建容器
   * @param {BuildJob} job - 构建任务
   * @param {string} buildDir - 构建目录
   */
  async createBuildContainer(job, buildDir) {
    try {
      const imageName = this.images[job.compiler] || this.images.default;
      
      // 确保镜像存在
      await this.pullImageIfNeeded(imageName);
      
      // 创建容器配置
      const containerConfig = {
        Image: imageName,
        Cmd: ['/bin/bash', '-c', this.getBuildCommand(job)],
        Env: this.getBuildEnv(job),
        WorkingDir: '/workspace',
        HostConfig: {
          Binds: [`${path.resolve(buildDir)}:/workspace:rw`],
          Memory: 4 * 1024 * 1024 * 1024, // 4GB 内存限制
          CpuQuota: 200000, // 2个CPU核心
          AutoRemove: false,
          NetworkMode: 'none', // 无网络访问安全
          SecurityOpt: ['no-new-privileges:true']
        },
        Labels: {
          'yulecommunity.jobId': job.jobId,
          'yulecommunity.userId': job.userId,
          'yulecommunity.project': job.projectName
        }
      };
      
      logger.info(`Creating container for job ${job.jobId} with image ${imageName}`);
      
      const container = await docker.createContainer(containerConfig);
      
      // 保存容器信息
      this.containers.set(job.jobId, {
        containerId: container.id,
        jobId: job.jobId,
        createdAt: new Date()
      });
      
      // 更新任务信息
      job.docker.containerId = container.id;
      job.docker.image = imageName;
      job.docker.buildTime = new Date();
      await job.save();
      
      return container;
    } catch (error) {
      logger.error(`Failed to create container for job ${job.jobId}:`, error);
      throw error;
    }
  }

  /**
   * 启动容器并执行构建
   */
  async runBuild(job, buildDir) {
    let container = null;
    let logStream = null;
    
    try {
      // 创建容器
      container = await this.createBuildContainer(job, buildDir);
      
      // 设置超时
      const timeout = job.timeout * 1000 || 1800000; // 默认30分钟
      
      // 启动容器
      await container.start();
      logger.info(`Container started for job ${job.jobId}`);
      
      // 获取容器日志
      logStream = await container.logs({
        follow: true,
        stdout: true,
        stderr: true
      });
      
      // 处理日志输出
      this.handleContainerLogs(job, logStream);
      
      // 等待容器完成
      const result = await this.waitForContainer(container, timeout);
      
      // 获取退出码
      const exitCode = result.StatusCode;
      
      if (exitCode === 0) {
        logger.info(`Container completed successfully for job ${job.jobId}`);
        return { success: true, exitCode };
      } else {
        logger.warn(`Container exited with code ${exitCode} for job ${job.jobId}`);
        return { success: false, exitCode };
      }
      
    } catch (error) {
      logger.error(`Build in container failed for job ${job.jobId}:`, error);
      throw error;
    } finally {
      if (logStream) {
        logStream.destroy();
      }
      
      // 清理容器
      if (container) {
        await this.cleanupContainer(job.jobId);
      }
    }
  }

  /**
   * 处理容器日志
   */
  handleContainerLogs(job, logStream) {
    const { buildService } = require('./buildService');
    
    logStream.on('data', (chunk) => {
      const message = chunk.toString('utf8').trim();
      if (message) {
        buildService.addLog(job, 'info', message, 'docker');
      }
    });
    
    logStream.on('error', (error) => {
      logger.error(`Container log stream error for job ${job.jobId}:`, error);
    });
  }

  /**
   * 等待容器完成
   */
  async waitForContainer(container, timeout) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(async () => {
        try {
          await container.stop();
          reject(new Error('Container execution timeout'));
        } catch (e) {
          reject(new Error('Container execution timeout'));
        }
      }, timeout);
      
      container.wait().then(result => {
        clearTimeout(timer);
        resolve(result);
      }).catch(error => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  /**
   * 停止容器
   */
  async stopContainer(containerId) {
    try {
      const container = docker.getContainer(containerId);
      await container.stop({ t: 10 }); // 10秒超时
      logger.info(`Container stopped: ${containerId}`);
      return true;
    } catch (error) {
      logger.error(`Failed to stop container ${containerId}:`, error);
      return false;
    }
  }

  /**
   * 删除容器
   */
  async removeContainer(containerId) {
    try {
      const container = docker.getContainer(containerId);
      await container.remove({ force: true });
      logger.info(`Container removed: ${containerId}`);
      return true;
    } catch (error) {
      logger.error(`Failed to remove container ${containerId}:`, error);
      return false;
    }
  }

  /**
   * 清理容器
   */
  async cleanupContainer(jobId) {
    const containerInfo = this.containers.get(jobId);
    
    if (containerInfo) {
      try {
        await this.stopContainer(containerInfo.containerId);
        await this.removeContainer(containerInfo.containerId);
        this.containers.delete(jobId);
      } catch (error) {
        logger.error(`Cleanup container failed for job ${jobId}:`, error);
      }
    }
  }

  /**
   * 检查并拉取镜像
   */
  async pullImageIfNeeded(imageName) {
    try {
      const images = await docker.listImages({
        filters: { reference: [imageName] }
      });
      
      if (images.length === 0) {
        logger.info(`Pulling image: ${imageName}`);
        const stream = await docker.pull(imageName);
        
        return new Promise((resolve, reject) => {
          docker.modem.followProgress(stream, (err, output) => {
            if (err) {
              reject(err);
            } else {
              logger.info(`Image pulled: ${imageName}`);
              resolve(output);
            }
          });
        });
      }
    } catch (error) {
      logger.error(`Failed to pull image ${imageName}:`, error);
      throw error;
    }
  }

  /**
   * 构建 Docker 镜像
   */
  async buildImage(dockerfilePath, tag) {
    try {
      logger.info(`Building image: ${tag}`);
      
      const stream = await docker.buildImage({
        context: dockerfilePath,
        src: ['Dockerfile']
      }, { t: tag });
      
      return new Promise((resolve, reject) => {
        docker.modem.followProgress(stream, (err, output) => {
          if (err) {
            reject(err);
          } else {
            logger.info(`Image built: ${tag}`);
            resolve(output);
          }
        });
      });
    } catch (error) {
      logger.error(`Failed to build image ${tag}:`, error);
      throw error;
    }
  }

  /**
   * 获取构建命令
   */
  getBuildCommand(job) {
    return `
      set -e
      echo "Starting build for ${job.projectName}..."
      cd /workspace
      
      # 设置编译器环境
      export COMPILER=${job.compiler}
      export TARGET=${job.targetPlatform}
      export BUILD_TYPE=${job.buildType}
      
      # 执行构建
      if [ -f "Makefile" ]; then
        make clean 2>/dev/null || true
        make -j$(nproc) 2>&1
      else
        echo "Error: No Makefile found"
        exit 1
      fi
      
      # 验证产物
      if [ -d "output" ]; then
        echo "Build artifacts:"
        ls -lh output/
      fi
      
      echo "Build completed successfully"
    `.trim();
  }

  /**
   * 获取构建环境变量
   */
  getBuildEnv(job) {
    return [
      `YULE_JOB_ID=${job.jobId}`,
      `YULE_USER_ID=${job.userId}`,
      `YULE_PROJECT=${job.projectName}`,
      `YULE_COMPILER=${job.compiler}`,
      `YULE_TARGET=${job.targetPlatform}`,
      `YULE_BUILD_TYPE=${job.buildType}`,
      `CCACHE_DIR=/workspace/.ccache`,
      `CCACHE_MAXSIZE=1G`
    ];
  }

  /**
   * 获取系统信息
   */
  async getSystemInfo() {
    try {
      const info = await docker.info();
      return {
        version: info.ServerVersion,
        containers: info.Containers,
        containersRunning: info.ContainersRunning,
        images: info.Images,
        memTotal: info.MemTotal,
        cpus: info.NCPU,
        architecture: info.Architecture
      };
    } catch (error) {
      logger.error('Failed to get Docker system info:', error);
      return null;
    }
  }

  /**
   * 清理无用的容器和镜像
   */
  async systemPrune() {
    try {
      logger.info('Running Docker system prune...');
      
      // 清理停止的容器
      const containers = await docker.listContainers({ all: true });
      for (const container of containers) {
        if (container.State === 'exited') {
          const c = docker.getContainer(container.Id);
          await c.remove({ force: true });
        }
      }
      
      // 清理无用的镜像
      await docker.pruneImages({ filters: { 'dangling': ['true'] } });
      
      logger.info('Docker system prune completed');
      return true;
    } catch (error) {
      logger.error('Docker system prune failed:', error);
      return false;
    }
  }
}

const dockerService = new DockerService();

module.exports = { dockerService, DockerService, docker };