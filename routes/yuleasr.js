const express = require('express');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const { authenticateToken } = require('../middleware/auth');
const { checkRole } = require('../middleware/rbac');

const router = express.Router();

// 配置导入/导出
const ImportExportService = {
  // 导出配置为多种格式
  exportConfig: (config, format) => {
    switch(format) {
      case 'json':
        return JSON.stringify(config, null, 2);
      case 'yaml':
        return generateYAML(config);
      case 'c':
      case 'cpp':
        return generateCCode(config);
      case 'xml':
        return generateXML(config);
      default:
        throw new Error(`不支持的格式: ${format}`);
    }
  },

  // 解析导入的配置
  parseImportedConfig: (content, format) => {
    switch(format) {
      case 'json':
        return JSON.parse(content);
      case 'yaml':
        return parseYAML(content);
      default:
        throw new Error(`不支持的导入格式: ${format}`);
    }
  }
};

// 配置模板
const configTemplates = new Map([
  ['stm32-basic', {
    name: 'STM32 基础配置',
    platform: 'stm32',
    description: '适用于STM32系列的基础ASR配置',
    settings: {
      language: 'zh-CN',
      sampleRate: 16000,
      audioFormat: 'PCM',
      engine: {
        type: 'embedded',
        modelSize: 'small',
        enableVAD: true,
        vadThreshold: 0.5,
        silenceTimeout: 500
      },
      endpoint: {
        type: 'local',
        url: '',
        reconnectInterval: 3000
      },
      advanced: {
        enableNoiseReduction: true,
        enableEchoCancellation: false,
        customDictionary: '',
        hotWords: ['小小语音'],
        confidenceThreshold: 0.7
      }
    }
  }],
  ['esp32-wifi', {
    name: 'ESP32 WiFi 连接配置',
    platform: 'esp32',
    description: 'ESP32使用WiFi连接云端ASR服务',
    settings: {
      language: 'zh-CN',
      sampleRate: 16000,
      audioFormat: 'PCM',
      engine: {
        type: 'cloud',
        modelSize: 'large',
        enableVAD: true,
        vadThreshold: 0.6,
        silenceTimeout: 800
      },
      endpoint: {
        type: 'websocket',
        url: 'wss://asr.yuletech.cn/stream',
        reconnectInterval: 5000
      },
      advanced: {
        enableNoiseReduction: true,
        enableEchoCancellation: true,
        customDictionary: '',
        hotWords: [],
        confidenceThreshold: 0.8
      }
    }
  }],
  ['linux-server', {
    name: 'Linux 服务器配置',
    platform: 'linux',
    description: '服务器端高性能ASR配置',
    settings: {
      language: 'zh-CN',
      sampleRate: 48000,
      audioFormat: 'PCM',
      engine: {
        type: 'hybrid',
        modelSize: 'xlarge',
        enableVAD: true,
        vadThreshold: 0.4,
        silenceTimeout: 1000
      },
      endpoint: {
        type: 'grpc',
        url: 'localhost:50051',
        reconnectInterval: 3000
      },
      advanced: {
        enableNoiseReduction: true,
        enableEchoCancellation: true,
        customDictionary: '',
        hotWords: [],
        confidenceThreshold: 0.85
      }
    }
  }]
]);

// 配置验证规则
const validationRules = {
  stm32: {
    maxSampleRate: 48000,
    maxBufferSize: 8192,
    supportedFormats: ['PCM', 'ADPCM'],
    maxHotWords: 10
  },
  esp32: {
    maxSampleRate: 48000,
    maxBufferSize: 4096,
    supportedFormats: ['PCM'],
    maxHotWords: 5
  },
  linux: {
    maxSampleRate: 96000,
    maxBufferSize: 65536,
    supportedFormats: ['PCM', 'WAV', 'FLAC'],
    maxHotWords: 100
  }
};

// 配置存储 (实际项目使用数据库)
const configs = new Map();
const configVersions = new Map();

/**
 * GET /api/yuleasr/configs
 * 获取用户的配置列表
 */
router.get('/configs', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { team, shared } = req.query;
    
    let userConfigs = Array.from(configs.values()).filter(config => {
      // 筛选条件
      if (config.ownerId !== userId && !config.collaborators.includes(userId)) {
        return false;
      }
      if (team && config.teamId !== team) return false;
      if (shared !== undefined && config.isShared !== (shared === 'true')) return false;
      return true;
    });

    res.json({
      success: true,
      data: userConfigs.map(config => ({
        id: config.id,
        name: config.name,
        description: config.description,
        platform: config.platform,
        version: config.version,
        updatedAt: config.updatedAt,
        isShared: config.isShared,
        teamId: config.teamId,
        teamName: config.teamName,
        ownerId: config.ownerId,
        collaborators: config.collaborators.length
      }))
    });
  } catch (error) {
    logger.error('Get configs error:', error);
    res.status(500).json({ error: '获取配置列表失败' });
  }
});

/**
 * POST /api/yuleasr/configs
 * 创建新配置
 */
router.post('/configs', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { name, description, platform, settings, teamId } = req.body;

    if (!name || !platform) {
      return res.status(400).json({ 
        error: '缺少必要参数',
        required: ['name', 'platform']
      });
    }

    const configId = uuidv4();
    const now = new Date();
    
    const newConfig = {
      id: configId,
      name,
      description: description || '',
      platform,
      version: '1.0.0',
      settings: settings || getDefaultSettings(platform),
      ownerId: userId,
      collaborators: [],
      teamId: teamId || null,
      teamName: null,
      isShared: false,
      createdAt: now,
      updatedAt: now,
      syncStatus: 'synced',
      lastSyncedAt: now
    };

    configs.set(configId, newConfig);
    
    // 初始化版本历史
    configVersions.set(configId, [{
      version: '1.0.0',
      config: JSON.parse(JSON.stringify(newConfig.settings)),
      authorId: userId,
      comment: '初始创建',
      timestamp: now
    }]);

    logger.info(`Config created: ${configId} by user ${userId}`);

    res.status(201).json({
      success: true,
      message: '配置创建成功',
      data: {
        id: configId,
        name: newConfig.name,
        platform: newConfig.platform,
        version: newConfig.version,
        createdAt: newConfig.createdAt
      }
    });
  } catch (error) {
    logger.error('Create config error:', error);
    res.status(500).json({ error: '创建配置失败' });
  }
});

/**
 * GET /api/yuleasr/configs/:id
 * 获取配置详情
 */
router.get('/configs/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    
    const config = configs.get(id);
    
    if (!config) {
      return res.status(404).json({ error: '配置不存在' });
    }

    // 权限检查
    if (!hasAccess(config, userId)) {
      return res.status(403).json({ error: '无权访问此配置' });
    }

    res.json({
      success: true,
      data: {
        id: config.id,
        name: config.name,
        description: config.description,
        platform: config.platform,
        version: config.version,
        settings: config.settings,
        ownerId: config.ownerId,
        collaborators: config.collaborators,
        teamId: config.teamId,
        teamName: config.teamName,
        isShared: config.isShared,
        createdAt: config.createdAt,
        updatedAt: config.updatedAt,
        syncStatus: config.syncStatus
      }
    });
  } catch (error) {
    logger.error('Get config error:', error);
    res.status(500).json({ error: '获取配置失败' });
  }
});

/**
 * PUT /api/yuleasr/configs/:id
 * 更新配置
 */
router.put('/configs/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { name, description, settings, versionComment } = req.body;
    
    const config = configs.get(id);
    
    if (!config) {
      return res.status(404).json({ error: '配置不存在' });
    }

    // 权限检查
    if (!canEdit(config, userId)) {
      return res.status(403).json({ error: '无权编辑此配置' });
    }

    const now = new Date();
    
    // 更新版本号
    const versionParts = config.version.split('.').map(Number);
    versionParts[2]++;
    const newVersion = versionParts.join('.');

    // 更新配置
    if (name) config.name = name;
    if (description !== undefined) config.description = description;
    if (settings) {
      config.settings = settings;
      
      // 保存版本历史
      const versions = configVersions.get(id) || [];
      versions.push({
        version: newVersion,
        config: JSON.parse(JSON.stringify(settings)),
        authorId: userId,
        comment: versionComment || '更新配置',
        timestamp: now
      });
      configVersions.set(id, versions);
      config.version = newVersion;
    }
    
    config.updatedAt = now;
    config.syncStatus = 'synced';
    config.lastSyncedAt = now;

    logger.info(`Config updated: ${id} by user ${userId}`);

    res.json({
      success: true,
      message: '配置已更新',
      data: {
        id: config.id,
        name: config.name,
        version: config.version,
        updatedAt: config.updatedAt
      }
    });
  } catch (error) {
    logger.error('Update config error:', error);
    res.status(500).json({ error: '更新配置失败' });
  }
});

/**
 * DELETE /api/yuleasr/configs/:id
 * 删除配置
 */
router.delete('/configs/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    
    const config = configs.get(id);
    
    if (!config) {
      return res.status(404).json({ error: '配置不存在' });
    }

    // 只有所有者可以删除
    if (config.ownerId !== userId) {
      return res.status(403).json({ error: '只有所有者可以删除配置' });
    }

    configs.delete(id);
    configVersions.delete(id);

    logger.info(`Config deleted: ${id} by user ${userId}`);

    res.json({
      success: true,
      message: '配置已删除'
    });
  } catch (error) {
    logger.error('Delete config error:', error);
    res.status(500).json({ error: '删除配置失败' });
  }
});

/**
 * GET /api/yuleasr/configs/:id/versions
 * 获取配置版本历史
 */
router.get('/configs/:id/versions', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    
    const config = configs.get(id);
    
    if (!config) {
      return res.status(404).json({ error: '配置不存在' });
    }

    if (!hasAccess(config, userId)) {
      return res.status(403).json({ error: '无权访问' });
    }

    const versions = configVersions.get(id) || [];

    res.json({
      success: true,
      data: versions.map(v => ({
        version: v.version,
        authorId: v.authorId,
        comment: v.comment,
        timestamp: v.timestamp
      }))
    });
  } catch (error) {
    logger.error('Get config versions error:', error);
    res.status(500).json({ error: '获取版本历史失败' });
  }
});

/**
 * POST /api/yuleasr/configs/:id/share
 * 共享配置
 */
router.post('/configs/:id/share', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { teamId, collaborators } = req.body;
    
    const config = configs.get(id);
    
    if (!config) {
      return res.status(404).json({ error: '配置不存在' });
    }

    if (config.ownerId !== userId) {
      return res.status(403).json({ error: '只有所有者可以共享配置' });
    }

    if (teamId) {
      config.teamId = teamId;
      config.isShared = true;
    }
    
    if (collaborators && Array.isArray(collaborators)) {
      config.collaborators = [...new Set([...config.collaborators, ...collaborators])];
    }

    config.updatedAt = new Date();

    logger.info(`Config shared: ${id} by user ${userId}`);

    res.json({
      success: true,
      message: '配置已共享',
      data: {
        id: config.id,
        isShared: config.isShared,
        teamId: config.teamId,
        collaborators: config.collaborators
      }
    });
  } catch (error) {
    logger.error('Share config error:', error);
    res.status(500).json({ error: '共享配置失败' });
  }
});

/**
 * POST /api/yuleasr/configs/:id/sync
 * 云端同步
 */
router.post('/configs/:id/sync', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { localVersion } = req.body;
    
    const config = configs.get(id);
    
    if (!config) {
      return res.status(404).json({ error: '配置不存在' });
    }

    if (!canEdit(config, userId)) {
      return res.status(403).json({ error: '无权同步' });
    }

    // 检查版本冲突
    if (localVersion && localVersion !== config.version) {
      return res.status(409).json({
        error: '版本冲突',
        serverVersion: config.version,
        localVersion,
        message: '配置已在其他地方更新，请先拉取最新版本'
      });
    }

    config.syncStatus = 'synced';
    config.lastSyncedAt = new Date();

    res.json({
      success: true,
      message: '同步成功',
      data: {
        id: config.id,
        version: config.version,
        syncStatus: config.syncStatus,
        lastSyncedAt: config.lastSyncedAt
      }
    });
  } catch (error) {
    logger.error('Sync config error:', error);
    res.status(500).json({ error: '同步失败' });
  }
});

/**
 * POST /api/yuleasr/configs/:id/generate
 * 生成 yuleASR 代码
 */
router.post('/configs/:id/generate', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { outputFormat = 'c' } = req.body;
    
    const config = configs.get(id);
    
    if (!config) {
      return res.status(404).json({ error: '配置不存在' });
    }

    if (!hasAccess(config, userId)) {
      return res.status(403).json({ error: '无权访问' });
    }

    // 生成代码
    const generatedCode = generateASRCode(config, outputFormat);

    logger.info(`Code generated for config: ${id} by user ${userId}`);

    res.json({
      success: true,
      data: {
        configId: id,
        format: outputFormat,
        code: generatedCode,
        generatedAt: new Date()
      }
    });
  } catch (error) {
    logger.error('Generate code error:', error);
    res.status(500).json({ error: '代码生成失败' });
  }
});

/**
 * POST /api/yuleasr/configs/:id/build
 * 提交构建任务
 */
router.post('/configs/:id/build', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { compiler, buildOptions } = req.body;
    
    const config = configs.get(id);
    
    if (!config) {
      return res.status(404).json({ error: '配置不存在' });
    }

    if (!hasAccess(config, userId)) {
      return res.status(403).json({ error: '无权访问' });
    }

    // 创建构建任务
    const buildJobId = uuidv4();
    
    logger.info(`Build job created for config: ${id}, job: ${buildJobId}`);

    res.status(202).json({
      success: true,
      message: '构建任务已提交',
      data: {
        jobId: buildJobId,
        configId: id,
        status: 'queued',
        estimatedTime: 300000 // 5分钟
      }
    });
  } catch (error) {
    logger.error('Create build job error:', error);
    res.status(500).json({ error: '创建构建任务失败' });
  }
});

// 辅助函数

function hasAccess(config, userId) {
  return config.ownerId === userId || 
         config.collaborators.includes(userId) ||
         (config.teamId && config.isShared);
}

function canEdit(config, userId) {
  return config.ownerId === userId || 
         config.collaborators.includes(userId);
}

function getDefaultSettings(platform) {
  return {
    language: 'zh-CN',
    sampleRate: 16000,
    audioFormat: 'PCM',
    engine: {
      type: 'embedded',
      modelSize: 'medium',
      enableVAD: true,
      vadThreshold: 0.5,
      silenceTimeout: 500
    },
    endpoint: {
      type: 'websocket',
      url: 'ws://localhost:8080/asr',
      authToken: '',
      reconnectInterval: 3000
    },
    advanced: {
      enableNoiseReduction: true,
      enableEchoCancellation: false,
      customDictionary: '',
      hotWords: [],
      confidenceThreshold: 0.7
    }
  };
}

function generateASRCode(config, format) {
  if (format === 'c' || format === 'cpp') {
    return generateCCode(config);
  } else if (format === 'json') {
    return JSON.stringify(config.settings, null, 2);
  } else if (format === 'yaml') {
    return generateYAML(config);
  }
  return '';
}

function generateCCode(config) {
  const s = config.settings;
  return `/**
 * yuleASR Configuration
 * Platform: ${config.platform}
 * Version: ${config.version}
 * Generated: ${new Date().toISOString()}
 */

#ifndef YULE_ASR_CONFIG_H
#define YULE_ASR_CONFIG_H

/* Basic Settings */
#define YULEASR_LANGUAGE        "${s.language}"
#define YULEASR_SAMPLE_RATE     ${s.sampleRate}
#define YULEASR_AUDIO_FORMAT    "${s.audioFormat}"

/* Engine Settings */
#define YULEASR_ENGINE_TYPE     "${s.engine.type}"
#define YULEASR_MODEL_SIZE      "${s.engine.modelSize}"
#define YULEASR_ENABLE_VAD      ${s.engine.enableVAD ? 1 : 0}
#define YULEASR_VAD_THRESHOLD   ${s.engine.vadThreshold}f
#define YULEASR_SILENCE_TIMEOUT ${s.engine.silenceTimeout}

/* Endpoint Settings */
#define YULEASR_ENDPOINT_TYPE   "${s.endpoint.type}"
#define YULEASR_ENDPOINT_URL    "${s.endpoint.url}"
#define YULEASR_RECONNECT_INTERVAL ${s.endpoint.reconnectInterval}

/* Advanced Settings */
#define YULEASR_ENABLE_NOISE_REDUCTION  ${s.advanced.enableNoiseReduction ? 1 : 0}
#define YULEASR_ENABLE_ECHO_CANCELLATION ${s.advanced.enableEchoCancellation ? 1 : 0}
#define YULEASR_CONFIDENCE_THRESHOLD    ${s.advanced.confidenceThreshold}f

/* Hot Words Count */
#define YULEASR_HOT_WORDS_COUNT ${s.advanced.hotWords.length}

${s.advanced.hotWords.length > 0 ? `/* Hot Words */\n${s.advanced.hotWords.map((w, i) => `#define YULEASR_HOT_WORD_${i} "${w}"`).join('\n')}` : ''}

#endif /* YULE_ASR_CONFIG_H */
`;
}

function generateYAML(config) {
  const s = config.settings;
  return `# yuleASR Configuration
# Platform: ${config.platform}
# Version: ${config.version}

basic:
  language: ${s.language}
  sampleRate: ${s.sampleRate}
  audioFormat: ${s.audioFormat}

engine:
  type: ${s.engine.type}
  modelSize: ${s.engine.modelSize}
  enableVAD: ${s.engine.enableVAD}
  vadThreshold: ${s.engine.vadThreshold}
  silenceTimeout: ${s.engine.silenceTimeout}

endpoint:
  type: ${s.endpoint.type}
  url: ${s.endpoint.url}
  reconnectInterval: ${s.endpoint.reconnectInterval}

advanced:
  enableNoiseReduction: ${s.advanced.enableNoiseReduction}
  enableEchoCancellation: ${s.advanced.enableEchoCancellation}
  confidenceThreshold: ${s.advanced.confidenceThreshold}
  hotWords:
${s.advanced.hotWords.map(w => `    - "${w}"`).join('\n')}
`;
}

module.exports = router;
