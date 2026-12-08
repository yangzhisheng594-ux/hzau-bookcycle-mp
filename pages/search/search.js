Page({
  data: {
    keyword: '',
    books: [],
    page: 1,
    pageSize: 12,
    total: 0,
    hasMore: false,
    hasSearched: false,
    isLoading: false,
    loadFailed: false,
    collection: '',
    pageTitle: '搜索书籍',
    // ISBN 直查
    isbn: '',
    lookupState: 'idle', // idle | loading | success | empty | error
    lookupBook: null,
    lookupMessage: ''
  },

  onLoad(options) {
    const keyword = decodeURIComponent(options.keyword || '').trim();
    const isbn = String(options.isbn || '').replace(/[^0-9Xx]/g, '');
    const collection = ['hot', 'recent'].includes(options.collection) ? options.collection : '';
    const pageTitle = isbn
      ? 'ISBN 查询'
      : collection === 'hot' ? '热门教材'
        : collection === 'recent' ? '新书上架' : '搜索书籍';
    this.setData({ keyword, isbn, collection, pageTitle });
    if (isbn) {
      this.lookupIsbn(isbn);
      this.loadBooks(true);
    } else if (keyword || collection) {
      this.loadBooks(true);
    }
  },

  onKeywordInput(event) {
    const keyword = event.detail.value;
    this.setData({
      keyword,
      // 改动关键词即退出 ISBN 模式
      isbn: '',
      lookupState: 'idle',
      lookupBook: null,
      collection: keyword ? '' : this.data.collection,
      pageTitle: keyword ? '搜索书籍' : this.data.pageTitle
    });
  },

  search() {
    const keyword = this.data.keyword.trim();
    if (!keyword && !this.data.collection) {
      wx.showToast({ title: '请输入搜索关键词', icon: 'none' });
      return;
    }
    // 10 位或 13 位数字 → 按 ISBN 精确查
    if (/^\d{9}[\dX]$|^97[89]\d{10}$/i.test(keyword)) {
      this.setData({ isbn: keyword, collection: '', pageTitle: 'ISBN 查询' });
      this.lookupIsbn(keyword);
      this.loadBooks(true);
      return;
    }
    this.setData({ isbn: '', lookupState: 'idle', lookupBook: null });
    this.loadBooks(true);
  },

  // ISBN → 书目信息
  async lookupIsbn(isbn) {
    this.setData({ lookupState: 'loading', lookupBook: null, lookupMessage: '' });
    try {
      const res = await wx.cloud.callFunction({
        name: 'lookupBookByIsbn',
        data: { isbn }
      });
      const payload = (res && res.result) || {};
      if (payload.success && payload.data) {
        this.setData({ lookupState: 'success', lookupBook: payload.data });
      } else {
        this.setData({ lookupState: 'empty', lookupMessage: payload.message || '未收录这本书' });
      }
    } catch (e) {
      console.error('[SearchPage] ISBN 查询失败:', e);
      this.setData({ lookupState: 'error', lookupMessage: '查询失败，请检查网络后重试' });
    }
  },

  retryIsbnLookup() {
    if (this.data.isbn) this.lookupIsbn(this.data.isbn);
  },

  async loadBooks(reset = false) {
    if (this.data.isLoading || (!reset && !this.data.hasMore)) return;
    const page = reset ? 1 : this.data.page + 1;
    this.setData({ isLoading: true, loadFailed: false });
    try {
      const keyword = this.data.keyword.trim();
      const isbn = this.data.isbn;
      const type = keyword || isbn ? 'search' : this.data.collection === 'hot' ? 'bestseller' : 'recent';
      // ISBN 模式按 isbn 精确筛同款在售
      const params = isbn
        ? { type, isbn, page, pageSize: this.data.pageSize }
        : { type, searchKeyword: keyword, page, pageSize: this.data.pageSize };
      const res = await wx.cloud.callFunction({ name: 'getBooks', data: params });
      if (!res.result || !res.result.success) throw new Error((res.result && res.result.message) || '搜索失败');
      const result = res.result;
      this.setData({
        books: reset ? result.data : this.data.books.concat(result.data || []),
        page,
        total: result.pagination.totalItems || 0,
        hasMore: Boolean(result.pagination.hasMore),
        hasSearched: true
      });
    } catch (error) {
      console.error('[SearchPage] loadBooks failed:', error);
      this.setData({ hasSearched: true, loadFailed: true });
      wx.showToast({ title: error.message || '搜索失败，请重试', icon: 'none' });
    } finally {
      this.setData({ isLoading: false });
      wx.stopPullDownRefresh();
    }
  },

  loadMore() { this.loadBooks(false); },
  onReachBottom() { this.loadBooks(false); },
  onPullDownRefresh() { this.loadBooks(true); },
  goBack() { wx.navigateBack(); },
  openDetail(event) { wx.navigateTo({ url: `/pages/bookDetail/bookDetail?id=${event.currentTarget.dataset.id}` }); }
});
