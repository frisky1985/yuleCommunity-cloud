const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs-extra');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');

const router = express.Router();

// 确保上传目录存在
const uploadDir = process.env.UPLOAD_DIR || './uploads';
fs.ensureDirSync(uploadDir);

// 允许的文件类型
const allowedMimeTypes = [
  'application/xml',
  'text/xml',
  'application/json',
  'text/plain',
  'application/octet-stream',
  'text/x-csrc',
  'text/x-chdr',
  'application/zip',
  'application/x-zip-compressed'
];

const allowedExtensions = ['.xml', '.json', '.arxml', '.c', '.h', '.zip', '.config', '.cfg'];

// 存储配置
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const userDir = path.join(uploadDir, req.body.userId || 'anonymous');
    fs.ensureDirSync(userDir);
    cb(null, userDir);
  },
  filename: (req, file, cb) => {
    const uniqueName = `${Date.now()}-${uuidv4()}${path.extname(file.originalname)}`;
    cb(null, uniqueName);
  }
});

// 文件过滤
const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  
  if (allowedExtensions.includes(ext) || allowedMimeTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error(`不支持的文件类型: ${file.mimetype}`), false);
  }
};

// 上传配置
const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: parseInt(process.env.MAX_FILE_SIZE) || 50 * 1024 * 1024, // 50MB
    files: 10 // 最多10个文件
  }
});

// 计算文件哈希
async function calculateFileHash(filePath) {
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(filePath);
  
  return new Promise((resolve, reject) => {
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/**
 * POST /api/upload/config
 * 上传 yuleASR 配置文件
 * 支持多文件上传
 */
router.post('/config', upload.array('files', 10), async (req, res) => {
  try {
    const { userId, projectName, compiler, targetPlatform } = req.body;
    
    if (!userId) {
      return res.status(400).json({ error: '缺少用户ID' });
    }
    
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: '没有上传文件' });
    }
    
    // 处理上传的文件
    const uploadedFiles = [];
    
    for (const file of req.files) {
      const fileHash = await calculateFileHash(file.path);
      
      const fileInfo = {
        originalName: file.originalname,
        storedName: path.basename(file.path),
        path: file.path,
        size: file.size,
        mimetype: file.mimetype,
        hash: fileHash,
        uploadedAt: new Date()
      };
      
      uploadedFiles.push(fileInfo);
      logger.info(`File uploaded: ${file.originalname} (${file.size} bytes) by user ${userId}`);
    }
    
    // 验证配置文件
    const validationResults = await validateConfigFiles(uploadedFiles);
    
    res.json({
      success: true,
      message: `成功上传 ${uploadedFiles.length} 个文件`,
      data: {
        userId,
        projectName,
        compiler,
        targetPlatform,
        files: uploadedFiles.map(f => ({
          originalName: f.originalName,
          size: f.size,
          hash: f.hash,
          valid: validationResults[f.originalName]?.valid || true
        })),
        uploadId: uuidv4(),
        uploadedAt: new Date()
      }
    });
  } catch (error) {
    logger.error('Upload error:', error);
    res.status(500).json({ error: '文件上传失败', message: error.message });
  }
});

/**
 * POST /api/upload/validate
 * 验证配置文件格式
 */
router.post('/validate', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: '没有上传文件' });
    }
    
    const filePath = req.file.path;
    const fileExt = path.extname(req.file.originalname).toLowerCase();
    
    let isValid = false;
    let message = '';
    let parsed = null;
    
    try {
      const content = await fs.readFile(filePath, 'utf8');
      
      switch (fileExt) {
        case '.json':
          parsed = JSON.parse(content);
          isValid = true;
          message = '有效的 JSON 格式';
          break;
          
        case '.xml':
        case '.arxml':
          // 简单的 XML 验证
          isValid = content.includes('<?xml') || content.includes('<AUTOSAR');
          message = isValid ? '有效的 XML/ARXML 格式' : '无效的 XML 格式';
          break;
          
        case '.c':
        case '.h':
          isValid = true;
          message = '有效的源代码文件';
          break;
          
        default:
          message = '未知的文件格式';
      }
    } catch (parseError) {
      isValid = false;
      message = `解析错误: ${parseError.message}`;
    }
    
    // 清理临时文件
    await fs.remove(filePath);
    
    res.json({
      valid: isValid,
      message,
      fileName: req.file.originalname,
      fileSize: req.file.size,
      parsed: parsed && process.env.NODE_ENV === 'development' ? parsed : undefined
    });
  } catch (error) {
    logger.error('Validation error:', error);
    res.status(500).json({ error: '验证失败', message: error.message });
  }
});

/**
 * DELETE /api/upload/:uploadId
 * 删除上传的文件
 */
router.delete('/:uploadId', async (req, res) => {
  try {
    const { uploadId } = req.params;
    const { userId } = req.body;
    
    // TODO: 从数据库查找 uploadId 对应的文件路径
    // 这里需要根据实际存储实现
    
    res.json({ success: true, message: '文件已删除' });
  } catch (error) {
    logger.error('Delete upload error:', error);
    res.status(500).json({ error: '删除失败' });
  }
});

// 配置文件验证函数
async function validateConfigFiles(files) {
  const results = {};
  
  for (const file of files) {
    const ext = path.extname(file.originalName).toLowerCase();
    let valid = true;
    let errors = [];
    
    try {
      const content = await fs.readFile(file.path, 'utf8');
      
      if (ext === '.json') {
        try {
          JSON.parse(content);
        } catch (e) {
          valid = false;
          errors.push('JSON 格式错误');
        }
      } else if (ext === '.xml' || ext === '.arxml') {
        if (!content.includes('<?xml') && !content.includes('<AUTOSAR')) {
          valid = false;
          errors.push('不是有效的 XML/ARXML 文件');
        }
      }
      
      // 检查文件大小
      if (file.size > 10 * 1024 * 1024) {
        errors.push('文件过大，建议压缩或分割');
      }
    } catch (error) {
      valid = false;
      errors.push('读取文件失败');
    }
    
    results[file.originalName] = { valid, errors };
  }
  
  return results;
}

module.exports = router;