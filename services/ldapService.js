/**
 * LDAP Service
 * LDAP集成服务
 */

const ldap = require('ldapjs');
const ldapConfig = require('../config/ldap');
const User = require('../models/User');
const Organization = require('../models/Organization');
const auditService = require('./auditService');

class LDAPService {
  constructor() {
    this.client = null;
    this.connected = false;
  }

  /**
   * 创建LDAP客户端
   */
  createClient() {
    const options = {
      url: ldapConfig.server.url,
      reconnect: true
    };

    if (ldapConfig.server.tls.enabled) {
      options.tlsOptions = {
        rejectUnauthorized: ldapConfig.server.tls.rejectUnauthorized
      };
      if (ldapConfig.server.tls.caCert) {
        options.tlsOptions.ca = [ldapConfig.server.tls.caCert];
      }
    }

    return ldap.createClient(options);
  }

  /**
   * 绑定LDAP服务器
   */
  async bind() {
    return new Promise((resolve, reject) => {
      this.client = this.createClient();
      
      this.client.bind(
        ldapConfig.server.bindDN,
        ldapConfig.server.bindCredentials,
        (err) => {
          if (err) {
            this.connected = false;
            reject(new Error(`LDAP绑定失败: ${err.message}`));
          } else {
            this.connected = true;
            resolve(true);
          }
        }
      );
    });
  }

  /**
   * 解绑LDAP
   */
  async unbind() {
    return new Promise((resolve) => {
      if (this.client) {
        this.client.unbind(() => {
          this.connected = false;
          resolve(true);
        });
      } else {
        resolve(true);
      }
    });
  }

  /**
   * 测试LDAP连接
   */
  async testConnection(config = null) {
    const originalConfig = ldapConfig;
    if (config) {
      // 使用传入的配置测试
      Object.assign(originalConfig.server, config.server || {});
    }

    try {
      await this.bind();
      await this.unbind();
      return { success: true, message: 'LDAP连接测试成功' };
    } catch (error) {
      throw new Error(`LDAP连接测试失败: ${error.message}`);
    }
  }

  /**
   * 搜索用户
   */
  async searchUsers(searchFilter = '') {
    try {
      await this.bind();

      const filter = searchFilter
        ? `(&(objectClass=person)(|(uid=*${searchFilter}*)(cn=*${searchFilter}*)(mail=*${searchFilter}*)))`
        : '(objectClass=person)';

      const opts = {
        filter,
        scope: 'sub',
        attributes: Object.values(ldapConfig.userMapping)
      };

      return new Promise((resolve, reject) => {
        const users = [];
        
        this.client.search(ldapConfig.server.searchBase, opts, (err, res) => {
          if (err) {
            reject(err);
            return;
          }

          res.on('searchEntry', (entry) => {
            users.push(this.mapLDAPUser(entry.pojo));
          });

          res.on('error', (err) => {
            reject(err);
          });

          res.on('end', () => {
            this.unbind();
            resolve(users);
          });
        });
      });
    } catch (error) {
      await this.unbind();
      throw error;
    }
  }

  /**
   * 搜索单个用户
   */
  async findUser(username) {
    try {
      await this.bind();

      const filter = ldapConfig.server.searchFilter.replace('{{username}}', username);
      
      const opts = {
        filter,
        scope: 'sub',
        attributes: Object.values(ldapConfig.userMapping)
      };

      return new Promise((resolve, reject) => {
        let user = null;
        
        this.client.search(ldapConfig.server.searchBase, opts, (err, res) => {
          if (err) {
            reject(err);
            return;
          }

          res.on('searchEntry', (entry) => {
            user = this.mapLDAPUser(entry.pojo);
          });

          res.on('error', (err) => {
            reject(err);
          });

          res.on('end', () => {
            this.unbind();
            resolve(user);
          });
        });
      });
    } catch (error) {
      await this.unbind();
      throw error;
    }
  }

  /**
   * 验证用户密码
   */
  async authenticate(username, password) {
    try {
      const user = await this.findUser(username);
      
      if (!user) {
        return { success: false, message: '用户不存在' };
      }

      // 使用用户DN进行绑定验证
      const userDN = user.dn;
      
      return new Promise((resolve, reject) => {
        const authClient = this.createClient();
        
        authClient.bind(userDN, password, async (err) => {
          authClient.unbind();
          
          if (err) {
            resolve({ success: false, message: '密码错误' });
          } else {
            resolve({ success: true, user });
          }
        });
      });
    } catch (error) {
      throw new Error(`LDAP认证失败: ${error.message}`);
    }
  }

  /**
   * 同步LDAP用户到本地数据库
   */
  async syncUsers() {
    if (!ldapConfig.sync.enabled) {
      return { synced: 0, message: 'LDAP同步已禁用' };
    }

    try {
      const ldapUsers = await this.searchUsers();
      let synced = 0;
      let errors = [];

      for (const ldapUser of ldapUsers) {
        try {
          await this.syncUserToLocal(ldapUser);
          synced++;
        } catch (err) {
          errors.push({ user: ldapUser.username, error: err.message });
        }
      }

      // 记录审计日志
      await auditService.log({
        action: 'LDAP_SYNC_COMPLETE',
        success: true,
        metadata: { synced, total: ldapUsers.length, errors: errors.length }
      });

      return { 
        synced, 
        total: ldapUsers.length, 
        errors: errors.length > 0 ? errors : undefined 
      };
    } catch (error) {
      throw new Error(`LDAP同步失败: ${error.message}`);
    }
  }

  /**
   * 将LDAP用户同步到本地
   */
  async syncUserToLocal(ldapUser) {
    const existingUser = await User.findOne({ username: ldapUser.username });
    
    const userData = {
      username: ldapUser.username,
      email: ldapUser.email,
      firstName: ldapUser.firstName,
      lastName: ldapUser.lastName,
      department: ldapUser.department,
      title: ldapUser.title,
      phone: ldapUser.phone,
      ldapEnabled: true,
      ldapDN: ldapUser.dn,
      updatedAt: new Date()
    };

    if (existingUser) {
      // 更新现有用户
      await User.findByIdAndUpdate(existingUser._id, userData);
    } else if (ldapConfig.sync.autoCreateUsers) {
      // 创建新用户
      const newUser = new User({
        ...userData,
        isActive: true,
        role: this.getRoleFromGroups(ldapUser.groups)
      });
      await newUser.save();
    }
  }

  /**
   * 从LDAP组获取角色
   */
  getRoleFromGroups(groups = []) {
    const { adminGroups, developerGroups, viewerGroups } = ldapConfig.groupMapping;
    
    for (const group of groups) {
      if (adminGroups.some(g => group.includes(g))) return 'admin';
      if (developerGroups.some(g => group.includes(g))) return 'developer';
      if (viewerGroups.some(g => group.includes(g))) return 'viewer';
    }
    
    return 'viewer';
  }

  /**
   * 映射LDAP用户属性
   */
  mapLDAPUser(entry) {
    const attributes = {};
    
    for (const attr of entry.attributes) {
      attributes[attr.type] = attr.values[0];
    }

    const mapping = ldapConfig.userMapping;
    
    return {
      dn: entry.dn,
      username: attributes[mapping.username] || '',
      email: attributes[mapping.email] || '',
      firstName: attributes[mapping.firstName] || '',
      lastName: attributes[mapping.lastName] || '',
      displayName: attributes[mapping.displayName] || '',
      department: attributes[mapping.department] || '',
      title: attributes[mapping.title] || '',
      phone: attributes[mapping.phone] || '',
      employeeID: attributes[mapping.employeeID] || ''
    };
  }
}

module.exports = new LDAPService();