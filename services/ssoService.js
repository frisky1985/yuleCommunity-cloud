/**
 * SSO Service
 * 单点登录服务
 */

const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const axios = require('axios');
const User = require('../models/User');
const Organization = require('../models/Organization');
const auditService = require('./auditService');

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

class SSOService {
  constructor() {
    this.providers = new Map();
    this.initializeProviders();
  }

  /**
   * 初始化SSO提供商
   */
  initializeProviders() {
    // 内置SSO提供商配置
    this.providers.set('saml', {
      name: 'SAML 2.0',
      type: 'saml',
      authenticate: this.authenticateSAML.bind(this)
    });

    this.providers.set('oauth2', {
      name: 'OAuth 2.0',
      type: 'oauth2',
      authenticate: this.authenticateOAuth2.bind(this)
    });

    this.providers.set('oidc', {
      name: 'OpenID Connect',
      type: 'oidc',
      authenticate: this.authenticateOIDC.bind(this)
    });
  }

  /**
   * 创建SSO认证请求
   */
  async createAuthRequest(provider, organizationId) {
    const org = await Organization.findById(organizationId);
    if (!org?.ssoConfig?.enabled) {
      throw new Error('SSO未启用');
    }

    const config = org.ssoConfig;
    const state = this.generateState();

    // 保存state用于验证回调
    await this.saveState(state, { organizationId, provider, createdAt: new Date() });

    let authUrl;

    switch (provider) {
      case 'oauth2':
        authUrl = this.buildOAuth2Url(config, state);
        break;
      case 'oidc':
        authUrl = this.buildOIDCUrl(config, state);
        break;
      case 'saml':
        authUrl = this.buildSAMLUrl(config, state);
        break;
      default:
        throw new Error(`不支持的SSO提供商: ${provider}`);
    }

    return { authUrl, state };
  }

  /**
   * 处理SSO回调
   */
  async handleCallback(provider, code, state) {
    // 验证state
    const stateData = await this.verifyState(state);
    if (!stateData) {
      throw new Error('无效的state参数');
    }

    const { organizationId } = stateData;
    const org = await Organization.findById(organizationId);
    
    if (!org?.ssoConfig) {
      throw new Error('组织SSO配置不存在');
    }

    let userInfo;

    switch (provider) {
      case 'oauth2':
        userInfo = await this.handleOAuth2Callback(org.ssoConfig, code);
        break;
      case 'oidc':
        userInfo = await this.handleOIDCCallback(org.ssoConfig, code);
        break;
      case 'saml':
        userInfo = await this.handleSAMLCallback(org.ssoConfig, code);
        break;
      default:
        throw new Error(`不支持的SSO提供商: ${provider}`);
    }

    // 查找或创建用户
    const user = await this.findOrCreateUser(userInfo, organizationId);

    // 生成JWT token
    const token = this.generateToken(user);

    // 记录登录日志
    await auditService.log({
      action: 'USER_LOGIN',
      userId: user._id,
      username: user.username,
      organizationId,
      success: true,
      metadata: { method: 'SSO', provider }
    });

    return { user, token };
  }

  /**
   * 构建OAuth2认证URL
   */
  buildOAuth2Url(config, state) {
    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: 'code',
      scope: config.scope || 'openid email profile',
      state
    });

    return `${config.authorizationUrl}?${params.toString()}`;
  }

  /**
   * 构建OIDC认证URL
   */
  buildOIDCUrl(config, state) {
    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: 'code',
      scope: config.scope || 'openid email profile',
      state,
      nonce: this.generateNonce()
    });

    return `${config.authorizationUrl}?${params.toString()}`;
  }

  /**
   * 构建SAML认证URL
   */
  buildSAMLUrl(config, state) {
    // SAML认证通常通过POST请求
    return config.ssoUrl;
  }

  /**
   * 处理OAuth2回调
   */
  async handleOAuth2Callback(config, code) {
    // 交换code获取token
    const tokenResponse = await axios.post(
      config.tokenUrl,
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri
      }),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      }
    );

    const { access_token } = tokenResponse.data;

    // 获取用户信息
    const userResponse = await axios.get(config.userInfoUrl, {
      headers: { Authorization: `Bearer ${access_token}` }
    });

    return this.normalizeUserInfo(userResponse.data);
  }

  /**
   * 处理OIDC回调
   */
  async handleOIDCCallback(config, code) {
    // 交换code获取token
    const tokenResponse = await axios.post(
      config.tokenUrl,
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri
      }),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      }
    );

    const { id_token } = tokenResponse.data;

    // 解析ID Token
    const payload = jwt.decode(id_token);

    return this.normalizeUserInfo(payload);
  }

  /**
   * 处理SAML回调
   */
  async handleSAMLCallback(config, samlResponse) {
    // 解析SAML Response
    const decoded = Buffer.from(samlResponse, 'base64').toString();
    
    // 简化实现 - 实际应该使用saml2-js等库
    return this.normalizeUserInfo({
      email: this.extractSAMLAttribute(decoded, 'email'),
      name: this.extractSAMLAttribute(decoded, 'name'),
      username: this.extractSAMLAttribute(decoded, 'username')
    });
  }

  /**
   * 从SAML响应中提取属性
   */
  extractSAMLAttribute(samlResponse, attribute) {
    // 简化实现
    const regex = new RegExp(`<saml:Attribute.*Name="${attribute}".*>(.*?)</saml:Attribute>`, 's');
    const match = samlResponse.match(regex);
    return match ? match[1].replace(/<[^>]*>/g, '').trim() : null;
  }

  /**
   * 标准化用户信息
   */
  normalizeUserInfo(rawInfo) {
    return {
      email: rawInfo.email || rawInfo.mail || rawInfo.upn,
      username: rawInfo.username || rawInfo.preferred_username || rawInfo.nameID,
      firstName: rawInfo.given_name || rawInfo.firstName,
      lastName: rawInfo.family_name || rawInfo.lastName,
      displayName: rawInfo.name || rawInfo.displayName,
      avatar: rawInfo.picture || rawInfo.avatar,
      groups: rawInfo.groups || rawInfo.roles || []
    };
  }

  /**
   * 查找或创建用户
   */
  async findOrCreateUser(userInfo, organizationId) {
    let user = await User.findOne({
      organizationId,
      $or: [
        { email: userInfo.email },
        { username: userInfo.username }
      ]
    });

    if (user) {
      // 更新用户信息
      user.lastLoginAt = new Date();
      user.ssoEnabled = true;
      user.firstName = userInfo.firstName || user.firstName;
      user.lastName = userInfo.lastName || user.lastName;
      await user.save();
    } else {
      // 创建新用户
      user = new User({
        email: userInfo.email,
        username: userInfo.username || userInfo.email.split('@')[0],
        firstName: userInfo.firstName,
        lastName: userInfo.lastName,
        organizationId,
        role: this.determineRole(userInfo.groups),
        ssoEnabled: true,
        isActive: true,
        lastLoginAt: new Date()
      });
      await user.save();
    }

    return user;
  }

  /**
   * 根据组确定角色
   */
  determineRole(groups = []) {
    // 根据SSO提供的组确定角色
    if (groups.some(g => g.toLowerCase().includes('admin'))) {
      return 'admin';
    }
    if (groups.some(g => g.toLowerCase().includes('developer'))) {
      return 'developer';
    }
    return 'viewer';
  }

  /**
   * 生成JWT token
   */
  generateToken(user) {
    return jwt.sign(
      {
        userId: user._id,
        username: user.username,
        email: user.email,
        role: user.role,
        organizationId: user.organizationId
      },
      JWT_SECRET,
      { expiresIn: '8h' }
    );
  }

  /**
   * 生成state参数
   */
  generateState() {
    return crypto.randomBytes(32).toString('hex');
  }

  /**
   * 生成nonce
   */
  generateNonce() {
    return crypto.randomBytes(16).toString('hex');
  }

  /**
   * 保存state
   */
  async saveState(state, data) {
    // 实际应该使用Redis等缓存
    // 这里简化处理
    this.stateCache = this.stateCache || new Map();
    this.stateCache.set(state, data);
    
    // 10分钟后过期
    setTimeout(() => {
      this.stateCache?.delete(state);
    }, 600000);
  }

  /**
   * 验证state
   */
  async verifyState(state) {
    if (!this.stateCache) return null;
    const data = this.stateCache.get(state);
    this.stateCache.delete(state);
    return data;
  }

  /**
   * 测试SSO连接
   */
  async testConnection(config) {
    try {
      // 测试基本连通性
      if (config.authorizationUrl) {
        await axios.head(config.authorizationUrl, { timeout: 5000 });
      }

      return {
        success: true,
        message: 'SSO配置测试成功'
      };
    } catch (error) {
      throw new Error(`SSO连接测试失败: ${error.message}`);
    }
  }

  /**
   * SAML认证
   */
  async authenticateSAML(config, samlResponse) {
    // 实现SAML认证逻辑
    throw new Error('SAML认证尚未实现');
  }

  /**
   * OAuth2认证
   */
  async authenticateOAuth2(config, code) {
    // 调用handleOAuth2Callback
    return this.handleOAuth2Callback(config, code);
  }

  /**
   * OIDC认证
   */
  async authenticateOIDC(config, code) {
    // 调用handleOIDCCallback
    return this.handleOIDCCallback(config, code);
  }
}

module.exports = new SSOService();