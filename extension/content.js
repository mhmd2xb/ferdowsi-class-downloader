// دانلودر ضبط ادوب کانکت
// ۱) روی صفحهٔ «جلسات درس» پورتال پویا: کنار هر جلسه دکمهٔ دانلود اضافه می‌کند.
// ۲) روی صفحهٔ ضبط Adobe Connect: دکمهٔ دانلود + سرعت پخش اضافه می‌کند.
(() => {
  if (window.__acDownloader) return;
  window.__acDownloader = true;

  function requestDownload(url, title, btn, mode) {
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'در حال آماده‌سازی…';
    let done = false;
    const finish = (msg) => {
      if (done) return;
      done = true;
      btn.disabled = false;
      btn.textContent = msg;
      setTimeout(() => { btn.textContent = old; }, 4000);
    };
    const timer = setTimeout(() => finish('پاسخی دریافت نشد؛ صفحه را رفرش (F5) کنید'), 6000);
    try {
      chrome.runtime.sendMessage({ type: 'downloadSession', url, title, mode: mode || 'video' }, (r) => {
        clearTimeout(timer);
        const err = chrome.runtime.lastError;
        if (err) {
          finish('خطا: ' + err.message);
        } else {
          finish(r && r.ok ? 'دانلود شروع شد ✅' : 'خطا: ' + ((r && r.error) || 'نامشخص'));
        }
      });
    } catch (e) {
      clearTimeout(timer);
      finish('افزونه به‌روزرسانی شده؛ صفحه را رفرش (F5) کنید');
    }
  }

  // --- صفحهٔ فهرست جلسات در پورتال ---
  if (location.hostname === 'pooya.um.ac.ir' && location.pathname.includes('VClassRecords.php')) {
    const links = document.querySelectorAll('a[href*="webinar"][href*=".um.ac.ir/"]');
    links.forEach((a) => {
      if (a.dataset.acDl) return;
      a.dataset.acDl = '1';
      const row = a.closest('tr');
      const title = row ? row.innerText.replace(/\s+/g, ' ').trim().slice(0, 80) : document.title;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = '⬇ دانلود جلسه';
      btn.style.cssText = 'margin-right:8px;background:#2563eb;color:#fff;border:0;padding:6px 12px;border-radius:8px;cursor:pointer;font-family:inherit';
      btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); requestDownload(a.href, title, btn); });
      const audioBtn = document.createElement('button');
      audioBtn.type = 'button';
      audioBtn.textContent = '🎧 فقط صدا';
      audioBtn.style.cssText = 'margin-right:6px;background:#059669;color:#fff;border:0;padding:6px 12px;border-radius:8px;cursor:pointer;font-family:inherit';
      audioBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); requestDownload(a.href, title, audioBtn, 'audio'); });
      a.after(btn);
      btn.after(audioBtn);
    });
    return;
  }

  // --- صفحهٔ ضبط Adobe Connect ---
  if (/^webinar\d*\.um\.ac\.ir$/.test(location.hostname) && window === window.top) {
    const box = document.createElement('div');
    box.dir = 'rtl';
    box.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:999999;background:#111827;color:#fff;' +
      'padding:12px;border-radius:12px;font-family:Tahoma,sans-serif;font-size:13px;box-shadow:0 4px 20px rgba(0,0,0,.4)';
    box.innerHTML =
      '<div style="font-weight:bold;margin-bottom:8px">دانلودر ضبط کلاس</div>' +
      '<button id="ac-dl" style="background:#2563eb;color:#fff;border:0;padding:8px 14px;border-radius:8px;cursor:pointer">⬇ دانلود جلسه</button> ' +
      '<button id="ac-dl-audio" style="background:#059669;color:#fff;border:0;padding:8px 14px;border-radius:8px;cursor:pointer">🎧 فقط صدا</button>' +
      '<div style="margin-top:8px">سرعت پخش: ' +
      [1, 1.25, 1.5, 2, 3].map(r => `<button data-rate="${r}" style="margin:2px;padding:4px 8px;border-radius:6px;border:0;cursor:pointer">${r}x</button>`).join('') +
      '</div>';
    document.body.appendChild(box);
    box.querySelector('#ac-dl').addEventListener('click', (e) => requestDownload(location.href, document.title, e.target));
    box.querySelector('#ac-dl-audio').addEventListener('click', (e) => requestDownload(location.href, document.title, e.target, 'audio'));
    const rateButtons = box.querySelectorAll('[data-rate]');
    rateButtons.forEach(b => b.addEventListener('click', () => {
      const rate = parseFloat(b.dataset.rate);
      const apply = (doc) => { if (doc) doc.querySelectorAll('video, audio').forEach(v => { v.playbackRate = rate; }); };
      apply(document);
      document.querySelectorAll('iframe').forEach(f => { try { apply(f.contentDocument); } catch (_) {} });
      rateButtons.forEach(btn => {
        btn.style.background = btn === b ? '#2563eb' : '';
        btn.style.color = btn === b ? '#fff' : '';
      });
    }));
  }
})();

if(location.hostname==="vu.um.ac.ir"){
  const attachFbr=()=>{
    for(const a of document.querySelectorAll('a[href*="pluginfile.php/"]:not([data-fbr-link])')){
      a.dataset.fbrLink="1";
      const u=new URL(a.href);
      if(u.origin!==location.origin||!u.pathname.toLowerCase().endsWith(".fbr"))continue;
      const button=document.createElement("button");
      button.type="button";button.textContent="تبدیل به MP4";
      button.style.cssText="margin:4px 10px;padding:4px 12px;background:#146b58;color:white;border:0;border-radius:7px;cursor:pointer;font:inherit";
      button.onclick=e=>{e.stopPropagation();chrome.runtime.sendMessage({type:"openFbr",url:u.href})};
      a.after(button);
    }
  };
  attachFbr();new MutationObserver(attachFbr).observe(document.body,{subtree:true,childList:true});
}
