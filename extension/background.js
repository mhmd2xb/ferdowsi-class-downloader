chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'downloadSession') {
    const url = chrome.runtime.getURL('converter.html') +
      '?url=' + encodeURIComponent(msg.url) + '&title=' + encodeURIComponent(msg.title || 'session') + '&mode=' + encodeURIComponent(msg.mode || 'video');
    chrome.tabs.create({ url })
      .then(() => sendResponse({ ok: true, count: 1 }))
      .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : 'خطا در باز کردن تب' }));
    return true;
  }
});

chrome.action.onClicked.addListener(()=>chrome.tabs.create({url:chrome.runtime.getURL("fbr.html")}));
chrome.runtime.onMessage.addListener((msg,sender)=>{
  if(msg.type!=="openFbr"||sender.origin!=="https://vu.um.ac.ir")return;
  const u=new URL(msg.url);
  if(u.origin==="https://vu.um.ac.ir"&&u.pathname.startsWith("/pluginfile.php/")&&/\.fbr$/i.test(u.pathname))
    chrome.tabs.create({url:chrome.runtime.getURL("fbr.html")+"#"+u.href});
});
