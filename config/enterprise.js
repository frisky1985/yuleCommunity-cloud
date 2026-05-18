/**
 * yuleCommunity Enterprise Configuration
 * 企业版全局配置
 */

module.exports = {
  // 企业版标识
  edition: 'enterprise',
  version: '1.0.0',
  
  // 功能开关
  features: {
    ldap: true,
    sso: true,
    audit: true,
    rbac: true,
    multiTenant: true,
    license: true,
    rateLimit: true
  },
  
  // 限制配置
  limits: {
    maxUsers: process.env.ENTERPRISE_MAX_USERS || 1000,
    maxOrganizations: process.env.ENTERPRISE_MAX_ORGS || 10,
    maxTeams: process.env.ENTERPRISE_MAX_TEAMS || 100,
    maxProjects: process.env.ENTERPRISE_MAX_PROJECTS || 500,
    maxStorage: process.env.ENTERPRISE_MAX_STORAGE || '100GB'
  },
  
  // 安全配置
  security: {
    requireMFA: process.env.REQUIRE_MFA === 'true',
    sessionTimeout: parseInt(process.env.SESSION_TIMEOUT) || 28800, // 8小时
    passwordPolicy: {
      minLength: 8,
      requireUppercase: true,
      requireLowercase: true,
      requireNumbers: true,
      requireSpecialChars: true,
      expiryDays: 90
    },
    allowedDomains: (process.env.ALLOWED_DOMAINS || '').split(',').filter(Boolean)
  },
  
  // 审计配置
  audit: {
    enabled: true,
    retentionDays: parseInt(process.env.AUDIT_RETENTION_DAYS) || 365,
    logLevel: process.env.AUDIT_LOG_LEVEL || 'info',
    exportFormat: ['json', 'csv', 'pdf']
  },
  
  // 多租户配置
  multiTenant: {
    enabled: true,
    isolationLevel: 'strict', // strict | logical
    sharedResources: ['settings', 'templates']
  },
  
  // 许可证配置
  license: {
    publicKey: process.env.LICENSE_PUBLIC_KEY,
    gracePeriodDays: 7,
    checkInterval: 3600000 // 1小时检查一次
  }
};