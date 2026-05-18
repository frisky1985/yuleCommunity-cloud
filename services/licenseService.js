/**
 * License Service
 * 授权管理服务
 */

const crypto = require('crypto');
const License = require('../models/License');
const Organization = require('../models/Organization');
const User = require('../models/User');
const enterpriseConfig = require('../config/enterprise');
const redis = require('../utils/redis');

class LicenseService {
  constructor() {
    this.checkInterval = null;
    this.startPeriodicCheck();
  }

  /**
   * 启动定期检查
   */
  startPeriodicCheck() {
    this.checkInterval = setInterval(async () => {
      await this.checkAllLicenses();
    }, enterpriseConfig.license.checkInterval);
  }

  /**
   * 检查所有授权
   */
  async checkAllLicenses() {
    try {
      const licenses = await License.find({ status: { $in: ['active', 'expiring'] } });
      
      for (const license of licenses) {
        await this.updateLicenseStatus(license);
      }
    } catch (error) {
      console.error('License check error:', error);
    }
  }

  /**
   * 验证License
   */
  async verifyLicense(organizationId = null) {
    const cacheKey = `license:${organizationId || 'default'}`;
    const cached = await redis.get(cacheKey);
    
    if (cached) {
      const result = JSON.parse(cached);
      // 缓存有效且未过期
      if (result.valid && new Date(result.expiresAt) > new Date()) {
        return result;
      }
    }

    try {
      let license;
      
      if (organizationId) {
        const org = await Organization.findById(organizationId).populate('licenseId');
        license = org?.licenseId;
      } else {
        license = await License.findOne({ isDefault: true });
      }

      if (!license) {
        return { valid: false, reason: 'NO_LICENSE' };
      }

      const result = await this.validateLicense(license);
      
      // 缓存结果5分钟
      await redis.setex(cacheKey, 300, JSON.stringify(result));
      
      return result;
    } catch (error) {
      return { valid: false, reason: 'VERIFY_ERROR', error: error.message };
    }
  }

  /**
   * 验证单个License
   */
  async validateLicense(license) {
    const now = new Date();
    
    // 检查是否过期
    if (license.expiresAt && license.expiresAt < now) {
      // 检查宽限期
      const gracePeriod = enterpriseConfig.license.gracePeriodDays * 24 * 60 * 60 * 1000;
      if (license.expiresAt.getTime() + gracePeriod < now.getTime()) {
        await License.findByIdAndUpdate(license._id, { status: 'expired' });
        return { 
          valid: false, 
          reason: 'EXPIRED',
          expiredAt: license.expiresAt 
        };
      } else {
        await License.findByIdAndUpdate(license._id, { status: 'grace_period' });
        return { 
          valid: true, 
          warning: 'GRACE_PERIOD',
          gracePeriodEnd: new Date(license.expiresAt.getTime() + gracePeriod)
        };
      }
    }

    // 检查是否被禁用
    if (license.status === 'suspended') {
      return { valid: false, reason: 'SUSPENDED' };
    }

    // 检查用户数限制
    if (license.limits?.maxUsers) {
      const userCount = await User.countDocuments({ 
        organizationId: license.organizationId 
      });
      
      if (userCount > license.limits.maxUsers) {
        return { 
          valid: false, 
          reason: 'USER_LIMIT_EXCEEDED',
          current: userCount,
          limit: license.limits.maxUsers
        };
      }
    }

    return {
      valid: true,
      type: license.type,
      expiresAt: license.expiresAt,
      limits: license.limits,
      features: license.features
    };
  }

  /**
   * 激活License
   */
  async activateLicense(licenseKey, organizationId = null) {
    try {
      // 解析License Key
      const licenseData = this.parseLicenseKey(licenseKey);
      
      if (!licenseData) {
        throw new Error('无效的License Key');
      }

      // 验证签名
      if (!this.verifySignature(licenseData)) {
        throw new Error('License签名无效');
      }

      // 检查是否已使用
      const existing = await License.findOne({ key: licenseKey });
      if (existing && existing.status === 'active' && !existing.isDefault) {
        throw new Error('License已被使用');
      }

      // 创建或更新License
      const licenseData_doc = {
        key: licenseKey,
        type: licenseData.type,
        status: 'active',
        issuedAt: new Date(licenseData.issuedAt),
        expiresAt: licenseData.expiresAt ? new Date(licenseData.expiresAt) : null,
        limits: licenseData.limits,
        features: licenseData.features,
        organizationId: organizationId,
        metadata: licenseData.metadata
      };

      let license;
      if (existing) {
        license = await License.findByIdAndUpdate(
          existing._id,
          licenseData_doc,
          { new: true }
        );
      } else {
        license = new License(licenseData_doc);
        await license.save();
      }

      // 更新组织的License引用
      if (organizationId) {
        await Organization.findByIdAndUpdate(
          organizationId,
          { licenseId: license._id }
        );
      }

      // 清除缓存
      await redis.del(`license:${organizationId || 'default'}`);

      return {
        success: true,
        license: {
          id: license._id,
          type: license.type,
          status: license.status,
          expiresAt: license.expiresAt,
          limits: license.limits
        }
      };
    } catch (error) {
      throw new Error(`License激活失败: ${error.message}`);
    }
  }

  /**
   * 解析License Key
   */
  parseLicenseKey(key) {
    try {
      const decoded = Buffer.from(key, 'base64').toString('utf8');
      return JSON.parse(decoded);
    } catch (error) {
      return null;
    }
  }

  /**
   * 验证License签名
   */
  verifySignature(licenseData) {
    const publicKey = enterpriseConfig.license.publicKey;
    if (!publicKey) {
      // 如果没有配置公钥，跳过验证（仅用于开发环境）
      return process.env.NODE_ENV === 'development';
    }

    try {
      const { signature, ...data } = licenseData;
      const verify = crypto.createVerify('SHA256');
      verify.update(JSON.stringify(data));
      return verify.verify(publicKey, signature, 'base64');
    } catch (error) {
      return false;
    }
  }

  /**
   * 更新License状态
   */
  async updateLicenseStatus(license) {
    const now = new Date();
    const daysUntilExpiry = license.expiresAt
      ? Math.ceil((license.expiresAt - now) / (24 * 60 * 60 * 1000))
      : null;

    if (daysUntilExpiry !== null && daysUntilExpiry <= 30 && daysUntilExpiry > 0) {
      if (license.status !== 'expiring') {
        await License.findByIdAndUpdate(license._id, { status: 'expiring' });
      }
    }

    return daysUntilExpiry;
  }

  /**
   * 获取授权信息
   */
  async getLicenseInfo(organizationId = null) {
    let license;
    
    if (organizationId) {
      const org = await Organization.findById(organizationId).populate('licenseId');
      license = org?.licenseId;
    } else {
      license = await License.findOne({ isDefault: true });
    }

    if (!license) {
      return { hasLicense: false };
    }

    const now = new Date();
    const daysUntilExpiry = license.expiresAt
      ? Math.ceil((license.expiresAt - now) / (24 * 60 * 60 * 1000))
      : null;

    // 获取当前使用量
    const userCount = await User.countDocuments({ organizationId });

    return {
      hasLicense: true,
      type: license.type,
      status: license.status,
      issuedAt: license.issuedAt,
      expiresAt: license.expiresAt,
      daysUntilExpiry,
      limits: {
        ...license.limits,
        currentUsers: userCount
      },
      features: license.features
    };
  }

  /**
   * 获取限制配置
   */
  async getLimits(organizationId = null) {
    const result = await this.verifyLicense(organizationId);
    
    if (!result.valid) {
      return enterpriseConfig.limits;
    }

    return {
      ...enterpriseConfig.limits,
      ...result.limits
    };
  }

  /**
   * 检查功能是否可用
   */
  async checkFeature(feature, organizationId = null) {
    const result = await this.verifyLicense(organizationId);
    
    if (!result.valid) {
      return false;
    }

    return result.features?.includes(feature) || false;
  }

  /**
   * 生成Trial License
   */
  async generateTrial(organizationId, days = 30) {
    const trialData = {
      type: 'trial',
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString(),
      limits: {
        maxUsers: 10,
        maxProjects: 5,
        maxTeams: 3
      },
      features: ['ldap', 'sso', 'audit', 'rbac']
    };

    const trialKey = Buffer.from(JSON.stringify(trialData)).toString('base64');
    
    return this.activateLicense(trialKey, organizationId);
  }
}

module.exports = new LicenseService();