# 用户系统 API 文档

## 收藏相关 API

### 1. 获取收藏列表
```http
GET /api/user/bookmarks
Authorization: Bearer <token>
```

**Query 参数:**
- `collection` - 按分类筛选 (默认: 'all')
- `type` - 按类型筛选 (article|module|tool|document)
- `page` - 页码 (默认: 1)
- `limit` - 每页数量 (默认: 20)
- `sort` - 排序方式 (默认: newest)

**响应:**
```json
{
  "success": true,
  "data": [{
    "bookmarkId": "...",
    "content": {
      "type": "article",
      "contentId": "article-slug",
      "title": "文章标题",
      "description": "...",
      "category": "AutoSAR",
      "tags": ["tag1", "tag2"]
    },
    "collection": "默认收藏",
    "bookmarkedAt": "2025-01-28T10:00:00Z"
  }],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 100,
    "totalPages": 5
  },
  "collections": ["默认收藏", "AutoSAR学习"]
}
```

### 2. 添加收藏
```http
POST /api/user/bookmarks
Authorization: Bearer <token>
Content-Type: application/json

{
  "content": {
    "type": "article",
    "contentId": "article-slug",
    "title": "文章标题",
    "description": "文章摘要",
    "category": "AutoSAR",
    "tags": ["tag1"],
    "url": "/blog/article-slug"
  },
  "collection": "默认收藏",
  "note": "个人备注"
}
```

**响应:**
```json
{
  "success": true,
  "message": "收藏成功",
  "bookmark": { ... }
}
```

### 3. 切换收藏（推荐）
```http
POST /api/user/bookmarks/toggle
Authorization: Bearer <token>
Content-Type: application/json

{
  "content": {
    "type": "article",
    "contentId": "article-slug",
    "title": "文章标题",
    "description": "...",
    "category": "AutoSAR",
    "url": "/blog/article-slug"
  }
}
```

**响应:**
```json
{
  "success": true,
  "action": "added", // 或 "removed"
  "bookmark": { ... } // added 时返回
}
```

### 4. 取消收藏
```http
DELETE /api/user/bookmarks/:contentId
Authorization: Bearer <token>
```

### 5. 批量检查收藏状态
```http
POST /api/user/bookmarks/check
Authorization: Bearer <token>
Content-Type: application/json

{
  "contentIds": ["id1", "id2", "id3"]
}
```

**响应:**
```json
{
  "success": true,
  "bookmarkedIds": ["id1", "id3"]
}
```

### 6. 更新收藏
```http
PUT /api/user/bookmarks/:bookmarkId
Authorization: Bearer <token>
Content-Type: application/json

{
  "collection": "新分类",
  "note": "新备注",
  "isPinned": true,
  "sortOrder": 1
}
```

---

## 积分相关 API

### 1. 获取积分信息
```http
GET /api/user/points
Authorization: Bearer <token>
```

**响应:**
```json
{
  "success": true,
  "data": {
    "total": 1250,
    "level": {
      "current": 3,
      "title": "工程师",
      "nextLevelPoints": 600,
      "progress": 75
    },
    "today": {
      "date": "2025-01-28",
      "count": 5,
      "points": 25,
      "actions": {
        "article.read": 3,
        "article.like": 2
      }
    },
    "statistics": {
      "totalEarned": 1500,
      "totalSpent": 250,
      "favoriteAction": "article.read",
      "lastActionAt": "2025-01-28T10:30:00Z"
    }
  }
}
```

### 2. 获取积分历史
```http
GET /api/user/points/history?page=1&limit=20
Authorization: Bearer <token>
```

### 3. 赚取积分
```http
POST /api/user/points/earn
Authorization: Bearer <token>
Content-Type: application/json

{
  "action": "article.read",
  "reference": {
    "type": "article",
    "id": "article-slug",
    "title": "文章标题"
  }
}
```

**积分动作列表:**
- `article.read` - 阅读文章 (+1/天限: 10)
- `article.like` - 点赞文章 (+2/天限: 20)
- `article.bookmark` - 收藏文章 (+3/天限: 10)
- `article.share` - 分享文章 (+5/天限: 5)
- `article.comment` - 评论文章 (+5/天限: 10)
- `article.publish` - 发布文章 (+50/天限: 5)
- `build.success` - 构建成功 (+10/天限: 5)
- `pr.merged` - PR 合并 (+50)
- `module.published` - 发布模块 (+100)
- `daily.login` - 每日登录 (+5)
- `profile.complete` - 完善资料 (+20)
- `invite.user` - 邀请用户 (+30)

### 4. 获取积分规则
```http
GET /api/user/points/rules
```

### 5. 获取排行榜
```http
GET /api/user/points/leaderboard?page=1&limit=50
```

---

## 用户统计 API

### 1. 获取用户统计
```http
GET /api/user/stats
Authorization: Bearer <token>
```

**响应:**
```json
{
  "success": true,
  "data": {
    "bookmarks": {
      "total": 50,
      "byType": {
        "article": 30,
        "module": 20
      },
      "byCollection": {
        "默认收藏": 40,
        "AutoSAR学习": 10
      }
    },
    "points": {
      "total": 1250,
      "level": {
        "current": 3,
        "title": "工程师"
      }
    }
  }
}
```

---

## 等级系统

| 等级 | 称号 | 所需积分 |
|-----|------|--------|
| 1 | 新手 | 0 |
| 2 | 学徒 | 100 |
| 3 | 工程师 | 300 |
| 4 | 高级工程师 | 600 |
| 5 | 专家 | 1000 |
| 6 | 大牛 | 2000 |
| 7 | 传说 | 5000 |
