Component({
  properties: {
    // state: idle | loading | success | empty | error
    state: { type: String, value: 'idle' },
    book: { type: Object, value: null },
    message: { type: String, value: '' },
    // 搜索页只需要展示，不需要「填入表单」
    showApply: { type: Boolean, value: true }
  },

  data: {
    sourceText: ''
  },

  observers: {
    'book, state': function (book, state) {
      if (!book || state !== 'success') {
        if (this.data.sourceText) this.setData({ sourceText: '' });
        return;
      }
      const map = {
        local: '本校教材库',
        'local+showapi': '本校教材库 + 网络书目',
        showapi: '网络书目'
      };
      const text = map[book.source] || '图书库';
      if (text !== this.data.sourceText) this.setData({ sourceText: text });
    }
  },

  methods: {
    onApply() { this.triggerEvent('apply'); },
    onRetry() { this.triggerEvent('retry'); },
    onLook() { this.triggerEvent('look'); }
  }
});
