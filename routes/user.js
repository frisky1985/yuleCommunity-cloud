const express = require('express');
const router = express.Router();
const { verifyToken, optionalAuth } = require('../middleware/auth');
const { Bookmark } = require('../models/Bookmark');
const { UserPoints, POINTS_RULES } = require('../models/UserPoints');
const logger = require('../utils/logger');

// ============================================
// 收藏相关 API
// ============================================

/**
 * @route   GET /api/user/bookmarks
 * @desc    获取用户收藏列表
 * @access  Private
 */
router.get('/bookmarks', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { 
      collection = 'all', 
      type, 
      page = 1, 
      limit = 20,
      sort = 'newest' 
    } = req.query;
    
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    const options = {
      collection: collection !== 'all' ? collection : undefined,
      type,
      limit: parseInt(limit),
      skip
    };
    
    const [bookmarks, total] = await Promise.all([
      Bookmark.getUserBookmarks(userId, options),
      Bookmark.countDocuments({ 
        userId,
        ...(collection !== 'all' && { collection }),
        ...(type && { 'content.type': type })
      })
    ]);
    
    // 获取用户的收藏分类
    const collections = await Bookmark.getUserCollections(userId);
    
    res.json({
      success: true,
      data: bookmarks,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        totalPages: Math.ceil(total / parseInt(limit))
      },
      collections
    });
    
  } catch (error) {
    logger.error('Get bookmarks error:', error);
    res.status(500).json({ 
      success: false, 
      message: '获取收藏失败' 
    });
  }
});

/**
 * @route   POST /api/user/bookmarks
 * @desc    添加收藏
 * @access  Private
 */
router.post('/bookmarks', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { content, collection = '默认收藏', note } = req.body;
    
    if (!content || !content.contentId || !content.title) {
      return res.status(400).json({
        success: false,
        message: '缺少必要的内容信息'
      });
    }
    
    // 检查是否已收藏
    const existing = await Bookmark.findOne({
      userId,
      'content.contentId': content.contentId
    });
    
    if (existing) {
      return res.status(409).json({
        success: false,
        message: '已收藏该内容',
        bookmark: existing
      });
    }
    
    const bookmark = new Bookmark({
      userId,
      content,
      collection,
      note
    });
    
    await bookmark.save();
    
    // 增加积分
    try {
      const userPoints = await UserPoints.findOrCreate(userId);
      await userPoints.addPoints('article.bookmark', {
        description: `收藏文章《${content.title}》`,
        reference: {
          type: content.type,
          id: content.contentId,
          title: content.title
        }
      });
    } catch (pointsError) {
      logger.warn('Add bookmark points error:', pointsError);
      // 不阻止收藏操作
    }
    
    res.json({
      success: true,
      message: '收藏成功',
      bookmark
    });
    
  } catch (error) {
    logger.error('Add bookmark error:', error);
    res.status(500).json({ 
      success: false, 
      message: '收藏失败' 
    });
  }
});

/**
 * @route   DELETE /api/user/bookmarks/:contentId
 * @desc    取消收藏
 * @access  Private
 */
router.delete('/bookmarks/:contentId', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { contentId } = req.params;
    
    const result = await Bookmark.deleteOne({
      userId,
      'content.contentId': contentId
    });
    
    if (result.deletedCount === 0) {
      return res.status(404).json({
        success: false,
        message: '未找到该收藏'
      });
    }
    
    res.json({
      success: true,
      message: '已取消收藏'
    });
    
  } catch (error) {
    logger.error('Delete bookmark error:', error);
    res.status(500).json({ 
      success: false, 
      message: '取消收藏失败' 
    });
  }
});

/**
 * @route   PUT /api/user/bookmarks/:bookmarkId
 * @desc    更新收藏（分类、备注、固顶）
 * @access  Private
 */
router.put('/bookmarks/:bookmarkId', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { bookmarkId } = req.params;
    const { collection, note, isPinned, sortOrder } = req.body;
    
    const updateData = {};
    if (collection !== undefined) updateData.collection = collection;
    if (note !== undefined) updateData.note = note;
    if (isPinned !== undefined) updateData.isPinned = isPinned;
    if (sortOrder !== undefined) updateData.sortOrder = sortOrder;
    
    const bookmark = await Bookmark.findOneAndUpdate(
      { bookmarkId, userId },
      updateData,
      { new: true }
    );
    
    if (!bookmark) {
      return res.status(404).json({
        success: false,
        message: '未找到该收藏'
      });
    }
    
    res.json({
      success: true,
      bookmark
    });
    
  } catch (error) {
    logger.error('Update bookmark error:', error);
    res.status(500).json({ 
      success: false, 
      message: '更新收藏失败' 
    });
  }
});

/**
 * @route   POST /api/user/bookmarks/check
 * @desc    批量检查收藏状态
 * @access  Private
 */
router.post('/bookmarks/check', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { contentIds } = req.body;
    
    if (!Array.isArray(contentIds)) {
      return res.status(400).json({
        success: false,
        message: 'contentIds 必须是数组'
      });
    }
    
    const bookmarks = await Bookmark.find({
      userId,
      'content.contentId': { $in: contentIds }
    }).select('content.contentId');
    
    const bookmarkedIds = bookmarks.map(b => b.content.contentId);
    
    res.json({
      success: true,
      bookmarkedIds
    });
    
  } catch (error) {
    logger.error('Check bookmarks error:', error);
    res.status(500).json({ 
      success: false, 
      message: '检查收藏状态失败' 
    });
  }
});

/**
 * @route   POST /api/user/bookmarks/toggle
 * @desc    切换收藏状态
 * @access  Private
 */
router.post('/bookmarks/toggle', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { content } = req.body;
    
    if (!content || !content.contentId) {
      return res.status(400).json({
        success: false,
        message: '缺少内容ID'
      });
    }
    
    const result = await Bookmark.toggleBookmark(userId, content);
    
    // 如果是新增收藏，增加积分
    if (result.action === 'added') {
      try {
        const userPoints = await UserPoints.findOrCreate(userId);
        await userPoints.addPoints('article.bookmark', {
          description: `收藏文章《${content.title}》`,
          reference: {
            type: content.type,
            id: content.contentId,
            title: content.title
          }
        });
      } catch (pointsError) {
        logger.warn('Add bookmark points error:', pointsError);
      }
    }
    
    res.json({
      success: true,
      action: result.action,
      bookmark: result.bookmark
    });
    
  } catch (error) {
    logger.error('Toggle bookmark error:', error);
    res.status(500).json({ 
      success: false, 
      message: '操作失败' 
    });
  }
});

// ============================================
// 积分相关 API
// ============================================

/**
 * @route   GET /api/user/points
 * @desc    获取用户积分信息
 * @access  Private
 */
router.get('/points', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    
    const userPoints = await UserPoints.findOrCreate(userId);
    const todayStats = userPoints.getTodayStats();
    
    res.json({
      success: true,
      data: {
        total: userPoints.total,
        level: userPoints.level,
        today: todayStats,
        statistics: userPoints.statistics
      }
    });
    
  } catch (error) {
    logger.error('Get points error:', error);
    res.status(500).json({ 
      success: false, 
      message: '获取积分信息失败' 
    });
  }
});

/**
 * @route   GET /api/user/points/history
 * @desc    获取积分历史
 * @access  Private
 */
router.get('/points/history', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { page = 1, limit = 20 } = req.query;
    
    const userPoints = await UserPoints.findOrCreate(userId);
    
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const history = userPoints.history.slice(skip, skip + parseInt(limit));
    
    res.json({
      success: true,
      data: history,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: userPoints.history.length
      }
    });
    
  } catch (error) {
    logger.error('Get points history error:', error);
    res.status(500).json({ 
      success: false, 
      message: '获取积分历史失败' 
    });
  }
});

/**
 * @route   POST /api/user/points/earn
 * @desc    赚取积分（用于前端触发的积分动作）
 * @access  Private
 */
router.post('/points/earn', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { action, reference } = req.body;
    
    if (!POINTS_RULES[action]) {
      return res.status(400).json({
        success: false,
        message: '无效的积分动作'
      });
    }
    
    const userPoints = await UserPoints.findOrCreate(userId);
    
    const result = await userPoints.addPoints(action, {
      description: POINTS_RULES[action].description || `通过${action}获得积分`,
      reference
    });
    
    res.json({
      success: result.success,
      data: result,
      message: result.success ? '积分增加成功' : result.message
    });
    
  } catch (error) {
    logger.error('Earn points error:', error);
    res.status(500).json({ 
      success: false, 
      message: '赚取积分失败' 
    });
  }
});

/**
 * @route   GET /api/user/points/rules
 * @desc    获取积分规则
 * @access  Public
 */
router.get('/points/rules', (req, res) => {
  res.json({
    success: true,
    data: POINTS_RULES
  });
});

/**
 * @route   GET /api/user/points/leaderboard
 * @desc    获取积分排行榜
 * @access  Public
 */
router.get('/points/leaderboard', async (req, res) => {
  try {
    const { page = 1, limit = 50 } = req.query;
    
    const leaderboard = await UserPoints.getLeaderboard({
      limit: parseInt(limit),
      skip: (parseInt(page) - 1) * parseInt(limit)
    });
    
    res.json({
      success: true,
      data: leaderboard
    });
    
  } catch (error) {
    logger.error('Get leaderboard error:', error);
    res.status(500).json({ 
      success: false, 
      message: '获取排行榜失败' 
    });
  }
});

// ============================================
// 用户统计 API
// ============================================

/**
 * @route   GET /api/user/stats
 * @desc    获取用户统计信息
 * @access  Private
 */
router.get('/stats', verifyToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    
    const [bookmarkStats, pointsData] = await Promise.all([
      Bookmark.getUserStats(userId),
      UserPoints.findOrCreate(userId)
    ]);
    
    res.json({
      success: true,
      data: {
        bookmarks: bookmarkStats,
        points: {
          total: pointsData.total,
          level: pointsData.level
        }
      }
    });
    
  } catch (error) {
    logger.error('Get user stats error:', error);
    res.status(500).json({ 
      success: false, 
      message: '获取用户统计失败' 
    });
  }
});

module.exports = router;
