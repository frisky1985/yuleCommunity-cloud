const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');

// 收藏模型 - 存储用户收藏的文章/模块
const BookmarkSchema = new mongoose.Schema({
  bookmarkId: {
    type: String,
    default: () => uuidv4(),
    unique: true,
    index: true
  },
  
  userId: {
    type: String,
    required: true,
    index: true
  },
  
  // 收藏的内容信息（嵌入式，避免关联查询）
  content: {
    type: {
      type: String,
      enum: ['article', 'module', 'tool', 'document'],
      required: true
    },
    contentId: {
      type: String,
      required: true
    },
    title: {
      type: String,
      required: true
    },
    slug: String,
    description: String,
    category: String,
    tags: [String],
    author: {
      id: String,
      name: String,
      avatar: String
    },
    coverImage: String,
    url: String
  },
  
  // 收藏分类（用户自定义）
  collection: {
    type: String,
    default: '默认收藏'
  },
  
  // 用户备注
  note: {
    type: String,
    maxlength: 500
  },
  
  // 收藏时间
  bookmarkedAt: {
    type: Date,
    default: Date.now
  },
  
  // 是否固顶
  isPinned: {
    type: Boolean,
    default: false
  },
  
  // 排序权重
  sortOrder: {
    type: Number,
    default: 0
  }
});

// 复合索引：用户 + 内容ID 唯一
BookmarkSchema.index({ userId: 1, 'content.contentId': 1 }, { unique: true });
BookmarkSchema.index({ userId: 1, bookmarkedAt: -1 });
BookmarkSchema.index({ userId: 1, isPinned: -1, sortOrder: 1 });

// 方法：检查是否已收藏
BookmarkSchema.methods.isBookmarked = function() {
  return true; // 实例存在即表示已收藏
};

// 静态方法：获取用户收藏列表
BookmarkSchema.statics.getUserBookmarks = async function(userId, options = {}) {
  const { collection, type, limit = 20, skip = 0 } = options;
  
  const query = { userId };
  if (collection && collection !== 'all') {
    query.collection = collection;
  }
  if (type) {
    query['content.type'] = type;
  }
  
  return this.find(query)
    .sort({ isPinned: -1, sortOrder: 1, bookmarkedAt: -1 })
    .limit(limit)
    .skip(skip)
    .lean();
};

// 静态方法：检查用户是否收藏了某内容
BookmarkSchema.statics.checkBookmarked = async function(userId, contentId) {
  const bookmark = await this.findOne({ userId, 'content.contentId': contentId });
  return !!bookmark;
};

// 静态方法：添加或取消收藏（切换）
BookmarkSchema.statics.toggleBookmark = async function(userId, contentData) {
  const existing = await this.findOne({ 
    userId, 
    'content.contentId': contentData.contentId 
  });
  
  if (existing) {
    await this.deleteOne({ _id: existing._id });
    return { action: 'removed', bookmark: null };
  }
  
  const bookmark = new this({
    userId,
    content: contentData
  });
  await bookmark.save();
  return { action: 'added', bookmark };
};

// 静态方法：获取用户收藏统计
BookmarkSchema.statics.getUserStats = async function(userId) {
  const stats = await this.aggregate([
    { $match: { userId } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        byType: {
          $push: '$content.type'
        },
        byCollection: {
          $push: '$collection'
        }
      }
    }
  ]);
  
  if (!stats.length) {
    return { total: 0, byType: {}, byCollection: {} };
  }
  
  const { total, byType, byCollection } = stats[0];
  
  // 计数分类
  const typeCount = byType.reduce((acc, type) => {
    acc[type] = (acc[type] || 0) + 1;
    return acc;
  }, {});
  
  const collectionCount = byCollection.reduce((acc, coll) => {
    acc[coll] = (acc[coll] || 0) + 1;
    return acc;
  }, {});
  
  return { total, byType: typeCount, byCollection: collectionCount };
};

// 静态方法：获取用户的收藏分类列表
BookmarkSchema.statics.getUserCollections = async function(userId) {
  const collections = await this.distinct('collection', { userId });
  return collections.sort();
};

const Bookmark = mongoose.model('Bookmark', BookmarkSchema);

module.exports = { Bookmark };
