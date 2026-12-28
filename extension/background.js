chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'downloadSession') {
    const url = chrome.runtime.getURL('converter.html') +
      '?url=' + encodeURIComponent(msg.url) + '&title=' + encodeURIComponent(msg.title || 'session');
    chrome.tabs.create({ url })
      .then(() => sendResponse({ ok: true, count: 1 }))
      .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : 'خطا در باز کردن تب' }));
    return true;
  }
});
