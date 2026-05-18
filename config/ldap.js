/**
 * LDAP/AD Integration Configuration
 * LDAP集成配置
 */

module.exports = {
  // LDAP服务器配置
  server: {
    url: process.env.LDAP_URL || 'ldap://localhost:389',
    bindDN: process.env.LDAP_BIND_DN || 'cn=admin,dc=example,dc=com',
    bindCredentials: process.env.LDAP_BIND_PASSWORD,
    searchBase: process.env.LDAP_SEARCH_BASE || 'ou=users,dc=example,dc=com',
    searchFilter: process.env.LDAP_SEARCH_FILTER || '(uid={{username}})',
    tls: {
      enabled: process.env.LDAP_TLS_ENABLED === 'true',
      rejectUnauthorized: process.env.LDAP_TLS_REJECT_UNAUTHORIZED !== 'false',
      caCert: process.env.LDAP_TLS_CA_CERT
    }
  },
  
  // Active Directory特定配置
  activeDirectory: {
    enabled: process.env.AD_ENABLED === 'true',
    url: process.env.AD_URL || 'ldap://ad.example.com:389',
    baseDN: process.env.AD_BASE_DN || 'dc=example,dc=com',
    usernameAttribute: 'sAMAccountName',
    userSearchFilter: '(sAMAccountName={{username}})',
    groupSearchBase: process.env.AD_GROUP_SEARCH_BASE || 'ou=groups,dc=example,dc=com',
    groupSearchFilter: '(member={{dn}})'
  },
  
  // 用户映射配置
  userMapping: {
    username: 'uid',
    email: 'mail',
    firstName: 'givenName',
    lastName: 'sn',
    displayName: 'cn',
    department: 'ou',
    title: 'title',
    phone: 'telephoneNumber',
    employeeID: 'employeeNumber'
  },
  
  // 组映射配置
  groupMapping: {
    enabled: true,
    adminGroups: (process.env.LDAP_ADMIN_GROUPS || 'cn=admins,ou=groups,dc=example,dc=com').split(','),
    developerGroups: (process.env.LDAP_DEVELOPER_GROUPS || '').split(',').filter(Boolean),
    viewerGroups: (process.env.LDAP_VIEWER_GROUPS || '').split(',').filter(Boolean)
  },
  
  // 同步配置
  sync: {
    enabled: process.env.LDAP_SYNC_ENABLED === 'true',
    interval: parseInt(process.env.LDAP_SYNC_INTERVAL) || 3600000, // 1小时
    autoCreateUsers: true,
    autoDisableUsers: true,
    syncGroups: true,
    syncAttributes: ['username', 'email', 'firstName', 'lastName', 'department', 'title']
  },
  
  // SSO配置
  sso: {
    enabled: process.env.LDAP_SSO_ENABLED === 'true',
    callbackURL: process.env.LDAP_SSO_CALLBACK_URL || '/api/auth/ldap/callback',
    logoutURL: process.env.LDAP_SSO_LOGOUT_URL
  }
};