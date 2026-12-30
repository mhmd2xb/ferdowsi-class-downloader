const params = new URLSearchParams(location.search);
const recordingUrl = params.get('url');
const audioOnly = params.get('mode') === 'audio';
const pdfOnly = params.get('mode') === 'pdf';
const lowSize = params.get('mode') === 'video-low';
const highQuality = params.get('mode') === 'video-high';
const title = (params.get('title') || 'session').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
document.getElementById('title').textContent = title;
const statusEl = document.getElementById('status');
const bar = document.getElementById('bar');
const logEl = document.getElementById('log');
document.getElementById('copy-log')?.addEventListener('click', async (e) => {
  try { await navigator.clipboard.writeText(logEl.textContent); e.target.textContent = 'کپی شد ✅'; }
  catch (_) { e.target.textContent = 'کپی نشد؛ دستی انتخاب کنید'; }
});
const downloadBox = document.getElementById('download-box');
const log = (m) => { logEl.textContent += m + '\n'; };
const setStatus = (m, pct) => { statusEl.textContent = m; if (pct != null) bar.value = pct; log(m); };

function isFlv(bytes) {
  return bytes && bytes.length >= 13 && bytes[0] === 0x46 && bytes[1] === 0x4c && bytes[2] === 0x56;
}

function flvStreamTypes(buf) {
  let hasAudio = false, hasVideo = false;
  let off = 13;
  while (off + 11 <= buf.length) {
    const type = buf[off];
    const size = (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3];
    if (off + 11 + size > buf.length) break;
    if (type === 8 && size > 0) hasAudio = true;
    if (type === 9 && size > 0) hasVideo = true;
    if (hasAudio && hasVideo) break;
    off += 11 + size + 4;
  }
  return { hasAudio, hasVideo };
}

function flvDuration(buf) {
  let off = 13, maxTs = 0;
  while (off + 11 <= buf.length) {
    const size = (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3];
    const ts = (buf[off + 4] << 16) | (buf[off + 5] << 8) | buf[off + 6] | (buf[off + 7] << 24);
    if (off + 11 + size > buf.length) break;
    if (ts > maxTs) maxTs = ts;
    off += 11 + size + 4;
  }
  return maxTs / 1000;
}

async function fetchFlv(url) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) return null;
      const data = new Uint8Array(await res.arrayBuffer());
      return isFlv(data) ? data : null;
    } catch (e) {
      lastErr = e;
      if (attempt < 3) {
        log('قطع ارتباط هنگام دانلود؛ تلاش دوباره ' + (attempt + 1) + ' از ۳…');
        await new Promise(r => setTimeout(r, attempt * 3000));
      }
    }
  }
  throw new Error('ارتباط با سرور دانشگاه هنگام دانلود قطع شد (Failed to fetch). اینترنت یا فیلترشکن را بررسی کنید و دوباره تلاش کنید.');
}

async function inflate(bytes) {
  const ds = new DecompressionStream('deflate');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function saveBlob(blob, ext) {
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = title + (ext || '.mp4');
  a.textContent = '⬇ ذخیرهٔ ' + (ext === '.m4a' ? 'صدا' : 'ویدیو') + ' (' + (blob.size / 1048576).toFixed(1) + ' مگابایت)';
  a.style.cssText = 'display:inline-block;background:#16a34a;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold';
  downloadBox.replaceChildren(a);
  a.click();
}

function saveNamed(data, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data]));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
}

async function canvasesToPdf(canvases) {
  const pages = [];
  for (const c of canvases) {
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    pages.push({ w: c.width, h: c.height, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  const enc = new TextEncoder();
  const parts = []; let offset = 0; const offsets = [];
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); offset += b.length; };
  push('%PDF-1.4\n');
  const n = pages.length;
  const pageIds = pages.map((_, i) => 3 + i * 3);
  offsets[1] = offset; push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offsets[2] = offset; push('2 0 obj\n<< /Type /Pages /Kids [' + pageIds.map(id => id + ' 0 R').join(' ') + '] /Count ' + n + ' >>\nendobj\n');
  pages.forEach((p, i) => {
    const pid = pageIds[i], cid = pid + 1, iid = pid + 2;
    offsets[pid] = offset;
    push(pid + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + p.w + ' ' + p.h + '] /Resources << /XObject << /Im ' + iid + ' 0 R >> >> /Contents ' + cid + ' 0 R >>\nendobj\n');
    const stream = 'q ' + p.w + ' 0 0 ' + p.h + ' 0 0 cm /Im Do Q';
    offsets[cid] = offset;
    push(cid + ' 0 obj\n<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream\nendobj\n');
    offsets[iid] = offset;
    push(iid + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.data.length + ' >>\nstream\n');
    push(p.data); push('\nendstream\nendobj\n');
  });
  const xref = offset, total = 3 + n * 3;
  push('xref\n0 ' + total + '\n0000000000 65535 f \n');
  for (let i = 1; i < total; i++) push(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  push('trailer\n<< /Size ' + total + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
  return new Blob(parts, { type: 'application/pdf' });
}

async function createFfmpeg() {
  const { FFmpeg } = FFmpegWASM;
  const ffmpeg = new FFmpeg();
  const tailLogs = [];
  ffmpeg.on('log', ({ message }) => {
    tailLogs.push(message);
    if (tailLogs.length > 30) tailLogs.shift();
    if (/error|invalid|failed/i.test(message)) log(message);
  });
  ffmpeg.on('progress', ({ progress }) => {
    if (typeof progress === 'number' && progress >= 0 && progress <= 1) {
      bar.value = Math.min(99, 65 + Math.round(progress * 34));
    }
  });
  await ffmpeg.load({
    coreURL: chrome.runtime.getURL('lib/ffmpeg-core.js'),
    wasmURL: chrome.runtime.getURL('lib/ffmpeg-core.wasm'),
  });
  return {
    ffmpeg,
    async exec(args) {
      const ret = await ffmpeg.exec(args);
      if (ret !== 0) {
        throw new Error('خطا در اجرای FFmpeg (کد ' + ret + '): ' + (tailLogs.slice(-3).join(' | ') || 'نامشخص'));
      }
    }
  };
}

// استخراج تصویر اسلاید از فایل SWF (DefineBitsLossless / Lossless2 / JPEG2 / JPEG3)
async function slideSwfToCanvas(buf) {
  let body = new Uint8Array(buf);
  if (body.length < 8 || (body[1] !== 0x57 || body[2] !== 0x53)) {
    throw new Error('فرمت SWF نامعتبر است');
  }
  if (body[0] === 0x43) body = await inflate(body.slice(8)); // CWS
  else if (body[0] === 0x46) body = body.slice(8); // FWS
  else throw new Error('فشرده‌سازی SWF پشتیبانی نمی‌شود');

  const nbits = body[0] >> 3;
  let off = Math.ceil((5 + 4 * nbits) / 8) + 4;
  while (off + 2 <= body.length) {
    const cl = body[off] | (body[off + 1] << 8); off += 2;
    const code = cl >> 6; let len = cl & 63;
    if (len === 63) {
      if (off + 4 > body.length) break;
      len = new DataView(body.buffer, body.byteOffset + off).getUint32(0, true);
      off += 4;
    }
    if (off + len > body.length) break;
    const data = body.slice(off, off + len); off += len;

    if (code === 36 || code === 20) {
      const fmt = data[2];
      const w = data[3] | (data[4] << 8), h = data[5] | (data[6] << 8);
      if (fmt !== 5) throw new Error('قالب تصویر اسلاید پشتیبانی نمی‌شود: ' + fmt);
      const raw = await inflate(data.slice(7));
      const rgba = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        if (code === 36) {
          // ARGB با آلفای premultiplied -> ترکیب روی پس‌زمینه سفید
          const a = raw[i * 4];
          const inv = 255 - a;
          rgba[i * 4] = Math.min(255, raw[i * 4 + 1] + inv);
          rgba[i * 4 + 1] = Math.min(255, raw[i * 4 + 2] + inv);
          rgba[i * 4 + 2] = Math.min(255, raw[i * 4 + 3] + inv);
          rgba[i * 4 + 3] = 255;
        } else {
          rgba[i * 4] = raw[i * 4 + 1];
          rgba[i * 4 + 1] = raw[i * 4 + 2];
          rgba[i * 4 + 2] = raw[i * 4 + 3];
          rgba[i * 4 + 3] = 255;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0);
      return canvas;
    }

    if (code === 21 || code === 35) {
      let imgBytes;
      if (code === 21) {
        imgBytes = data.slice(2);
      } else {
        const alphaOff = new DataView(data.buffer, data.byteOffset + 2).getUint32(0, true);
        imgBytes = data.slice(6, 6 + alphaOff);
      }
      // حذف هدر قدیمی 0xFF 0xD9 0xFF 0xD8 در برخی فایل‌های فلش
      if (imgBytes.length > 4 && imgBytes[0] === 0xff && imgBytes[1] === 0xd9 && imgBytes[2] === 0xff && imgBytes[3] === 0xd8) {
        imgBytes = imgBytes.slice(4);
      }
      const bmp = await createImageBitmap(new Blob([imgBytes]));
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width; canvas.height = bmp.height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, bmp.width, bmp.height);
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      return canvas;
    }

    if (code === 0) break;
  }
  throw new Error('تصویری در فایل اسلاید پیدا نشد');
}

function parseIndex(xml) {
  const streamMap = {};
  const ftStartMap = {};
  for (const m of xml.matchAll(/<Message time="(\d+)"[^>]*>([\s\S]*?)<\/Message>/g)) {
    const t = parseInt(m[1], 10) / 1000;
    for (const sm of m[2].matchAll(/<streamName>(?:<!\[CDATA\[)?\/?([^\]<\s]+)(?:\]\]>)?<\/streamName>/g)) {
      if (!(sm[1] in streamMap)) streamMap[sm[1]] = t;
    }
    // هر فایل FtContent ساعت خودش را دارد و از لحظهٔ شروع خودش در جلسه زمان می‌شمارد؛
    // اولین پیام فهرست که نام فایل را می‌آورد، شروع آن فایل در خط زمانی جلسه است.
    for (const fm of m[2].matchAll(/<fileName>(?:<!\[CDATA\[)?(FtContent\d+)(?:\]\]>)?<\/fileName>/g)) {
      if (!(fm[1] in ftStartMap)) ftStartMap[fm[1]] = t;
    }
  }
  const allStreams = Object.keys(streamMap);
  const maxTime = Math.max(0, ...[...xml.matchAll(/<Message time="(\d+)"/g)].map(m => parseInt(m[1], 10) / 1000));
  const metaDurations = [...xml.matchAll(/onMetaData[\s\S]{0,200}?<Number><!\[CDATA\[([\d.]+)\]\]>/g)].map(m => parseFloat(m[1]) || 0);
  const maxMetaDuration = metaDurations.length ? Math.max(...metaDurations) : 0;
  const playback = (xml.match(/<playbackFileName><!\[CDATA\[\/_a7\/([^/]+)\//) || [])[1];
  const content = (xml.match(/<theUrl><!\[CDATA\[\/_a7\/([^/]+)\//) || [])[1];
  const directPdfUrls = [
    ...xml.matchAll(/<downloadUrl>(?:<!\[CDATA\[)?([^\]<]*\.pdf[^\]<]*)(?:\]\]>)?<\/downloadUrl>/gi),
    ...xml.matchAll(/<theUrl>(?:<!\[CDATA\[)?([^\]<]*\.pdf[^\]<]*)(?:\]\]>)?<\/theUrl>/gi)
  ].map(m => m[1].replace(/&amp;/g, '&'));
  const fallbackPdfUrls = directPdfUrls.length ? [] :
    [...xml.matchAll(/(\/_a7\/[^\s\]<"']+\.pdf(?:\?[^\s\]<"']*)?)/gi)].map(m => m[1].replace(/&amp;/g, '&'));
  const allDownloadUrls = [...xml.matchAll(/<downloadUrl>(?:<!\[CDATA\[)?([^\]<]+)(?:\]\]>)?<\/downloadUrl>/gi)]
    .map(m => m[1].replace(/&amp;/g, '&').trim());
  const pdfUrls = directPdfUrls.length ? directPdfUrls : (fallbackPdfUrls.length ? fallbackPdfUrls : allDownloadUrls);
  const ctMap = {};
  for (const m of xml.matchAll(/<ctID><!\[CDATA\[(\d+)\]\]><\/ctID>[\s\S]{0,400}?<shareType><!\[CDATA\[(\w+)\]\]>/g)) ctMap[m[1]] = m[2];
  const ctPresMap = {};
  for (const m of xml.matchAll(/<ctID><!\[CDATA\[(-?\d+)\]\]><\/ctID>[\s\S]{0,1200}?\/_a7\/([A-Za-z0-9_-]+)\//g)) {
    if (!(m[1] in ctPresMap)) ctPresMap[m[1]] = m[2];
  }
  const ctPdfMap = {};
  for (const m of xml.matchAll(/<ctID><!\[CDATA\[(-?\d+)\]\]><\/ctID>[\s\S]{0,1500}?<downloadUrl>(?:<!\[CDATA\[)?([^\]<]*\.pdf[^\]<]*)(?:\]\]>)?<\/downloadUrl>/gi)) {
    if (!(m[1] in ctPdfMap)) ctPdfMap[m[1]] = m[2].replace(/&amp;/g, '&');
  }
  const ftMatches = [...xml.matchAll(/<fileName><!\[CDATA\[(FtContent\d+)\]\]>/g)].map(m => m[1]);
  const ftNames = ftMatches.length ? [...new Set(ftMatches)] : ['FtContent1'];
  return {
    allStreams,
    streamMap,
    presId: playback || content,
    presIds: [...new Set([...xml.matchAll(/\/_a7\/([A-Za-z0-9_-]+)\//g)].map(m => m[1]))],
    duration: maxTime > 0 ? maxTime : maxMetaDuration,
    pdfUrl: pdfUrls[pdfUrls.length - 1] || null,
    ftNames, ftStartMap, ctMap, ctPresMap, ctPdfMap
  };
}

function buildAudioFilter(audios, videoInputCount, sessionDuration) {
  if (!audios.length) return { aInputs: [], aFilter: '', hasAudioOut: false };
  const aInputs = audios.flatMap((a, i) => ['-copyts', '-i', 'audio' + i + '.flv']);
  if (audios.length === 1) {
    const ms = Math.round(audios[0].start * 1000);
    const idx = videoInputCount;
    const aFilter = ms > 50
      ? `[${idx}:a]aresample=async=1:first_pts=0,adelay=${ms}:all=1[aout]`
      : `[${idx}:a]aresample=async=1:first_pts=0[aout]`;
    return { aInputs, aFilter, hasAudioOut: true };
  }
  const delayed = audios.map((a, i) => {
    const ms = Math.round(a.start * 1000);
    const idx = videoInputCount + i;
    let end = a.dur > 0 ? a.dur : null;
    if (sessionDuration > 0 && a.start + (end || 0) > sessionDuration) end = Math.max(0.1, sessionDuration - a.start);
    const trim = end ? `atrim=0:${end.toFixed(2)},asetpts=PTS-STARTPTS,` : '';
    return `[${idx}:a]aresample=async=1:first_pts=0,${trim}${ms > 50 ? `adelay=${ms}:all=1` : 'anull'}[a${i}]`;
  });
  const mixInputs = audios.map((_, i) => `[a${i}]`).join('');
  const aFilter = delayed.join(';') + `;${mixInputs}amix=inputs=${audios.length}:duration=longest:normalize=0[aout]`;
  return { aInputs, aFilter, hasAudioOut: true };
}

(async () => {
  try {
    if (!recordingUrl) throw new Error('آدرس جلسه مشخص نیست');
    const u = new URL(recordingUrl);
    u.protocol = 'https:';
    const cleanPath = u.pathname.replace(/\/[^/]+\.html?$/i, '/').replace(/\/?$/, '/');
    const base = u.origin + cleanPath;

    setStatus('خواندن فهرست جلسه…', 5);
    let indexRes = await fetch(base + 'output/indexstream.xml', { credentials: 'include', signal: AbortSignal.timeout(60000) });
    if (!indexRes.ok) {
      const alt = u.origin + u.pathname.replace(/\/?$/, '/') + 'output/indexstream.xml';
      if (alt !== base + 'output/indexstream.xml') indexRes = await fetch(alt, { credentials: 'include', signal: AbortSignal.timeout(60000) });
    }
    if (indexRes.status === 401 || indexRes.status === 403) throw new Error('وارد حساب دانشگاه نشده‌اید یا نشست شما تمام شده است؛ اول در پورتال وارد شوید و دوباره تلاش کنید.');
    if (!indexRes.ok) throw new Error('خطا در دریافت فهرست جلسه (کد ' + indexRes.status + ') — آدرس: ' + base + 'output/indexstream.xml');
    const xml = await indexRes.text();
    if (/^\s*<(!doctype|html)/i.test(xml.slice(0, 200))) throw new Error('وارد حساب دانشگاه نشده‌اید یا نشست شما تمام شده است؛ اول در پورتال وارد شوید و دوباره تلاش کنید.');
    const { allStreams, streamMap, presId, presIds, pdfUrl, ftNames, ftStartMap, ctMap, ctPresMap, ctPdfMap, duration: dur0 } = parseIndex(xml);
    let duration = dur0;
    if (!allStreams.length) throw new Error('هیچ استریمی در جلسه پیدا نشد');
    log('مدت جلسه: ' + Math.round(duration / 60) + ' دقیقه');

    const safeDec = (s) => { try { return decodeURIComponent(s); } catch (_) { return s; } };
    if (pdfOnly) {
      const scanPdf = (text) => [...String(text).matchAll(/[^\s"'<>\[\]]+\.pdf(?:\?[^\s"'<>\[\]]*)?/gi)]
        .map(m => m[0].replace(/&amp;/g, '&').replace(/^(downloadUrl|theUrl|url)=/i, ''));
      let urls = [...new Set([pdfUrl, ...Object.values(ctPdfMap || {}), ...scanPdf(xml)].filter(Boolean))];
      if (!urls.length) {
        // لینک PDF بعضی جلسه‌ها فقط در رویدادهای FtContent است، نه در فهرست جلسه
        setStatus('جستجوی فایل PDF در رویدادهای جلسه…', 20);
        const ftCandidates = [...new Set([...ftNames, ...Array.from({ length: 10 }, (_, i) => 'FtContent' + (i + 1))])];
        for (const ftName of ftCandidates) {
          try {
            const ft = await fetchFlv(base + 'output/' + ftName + '.flv');
            if (!ft) continue;
            const parsed = parseFtContent(ft);
            if (parsed.pdfUrl && !urls.includes(parsed.pdfUrl)) urls.push(parsed.pdfUrl);
            for (const f of scanPdf(new TextDecoder('latin1').decode(ft))) if (!urls.includes(f)) urls.push(f);
          } catch (_) {}
        }
        if (urls.length) log('لینک PDF از رویدادهای جلسه پیدا شد');
      }
      if (!urls.length && (presIds || []).length) {
        // PDF ممکن است به‌صورت سند ارائه شده باشد؛ فایل اصلی کنار اسلایدهای تبدیل‌شده است
        setStatus('جستجوی فایل اصلی ارائه…', 30);
        for (const pid of presIds) {
          for (const probe of ['/_a7/' + pid + '/source/', '/_a7/' + pid + '/']) {
            try {
              const r = await fetch(new URL(probe, base), { credentials: 'include' });
              if (!r.ok) continue;
              const text = await r.text();
              const found = [...text.matchAll(/[^\s"'<>]+\.pdf(?:\?[^\s"'<>]*)?/gi)].map(m => m[0].replace(/&amp;/g, '&'));
              for (const f of found) {
                const full = f.startsWith('/') ? f : probe + f.split('/').pop();
                if (!urls.includes(full)) urls.push(full);
              }
            } catch (_) {}
          }
        }
        if (urls.length) log('فایل PDF کنار اسلایدهای ارائه پیدا شد');
      }
      log('تشخیص PDF: presIds=' + (presIds || []).join('، ') + ' | نوع محتواها: ' + JSON.stringify(ctMap) + ' | لینک‌های پیدا شده: ' + urls.length);
      const makeSlidePdfs = async () => {
        // فایل اصلی روی سرور نیست؛ از اسلایدهای ارائه PDF می‌سازیم، مثل نرم‌افزار دسکتاپ
        setStatus('ساخت PDF از اسلایدهای ارائه…', 40);
        let made = 0;
        const docCts = Object.entries(ctMap || {}).filter(([, t]) => t === 'document').map(([ct]) => ct);
        const deckIds = [...new Set(docCts.map(ct => (ctPresMap || {})[ct]).filter(Boolean))];
        const seenDecks = new Set();
        for (const pid of (deckIds.length ? deckIds : (presIds || []).slice(0, 3))) {
          const canvases = [];
          for (let baseN = 0; baseN < 400; baseN += 6) {
            const batch = await Promise.all(Array.from({ length: 6 }, async (_, k) => {
              try {
                const r = await fetch(u.origin + '/_a7/' + pid + '/default/data/slide' + (baseN + k) + '.swf', { credentials: 'include' });
                if (!r.ok) return null;
                const buf = await r.arrayBuffer();
                if (buf.byteLength < 100) return null;
                return await slideSwfToCanvas(buf);
              } catch (_) { return null; }
            }));
            const got = batch.filter(Boolean);
            canvases.push(...got);
            setStatus('ساخت PDF از اسلایدهای ارائه… ' + canvases.length + ' صفحه', 40 + Math.min(50, canvases.length));
            if (!got.length && canvases.length) break;
            if (!got.length && baseN >= 6) break;
          }
          if (!canvases.length) continue;
          const sigCtx = canvases[0].getContext('2d');
          const px = sigCtx.getImageData(0, 0, Math.min(8, canvases[0].width), Math.min(8, canvases[0].height)).data;
          const deckSig = canvases.length + ':' + canvases[0].width + 'x' + canvases[0].height + ':' + [...px].reduce((a, b) => a + b, 0);
          if (seenDecks.has(deckSig)) { log('فایل ارائه تکراری رد شد'); continue; }
          seenDecks.add(deckSig);
          const pdfBlob = await canvasesToPdf(canvases);
          saveNamed(await pdfBlob.arrayBuffer(), title + ' - اسلایدها' + (made ? ' ' + (made + 1) : '') + '.pdf');
          log('PDF اسلایدها ساخته شد: ' + canvases.length + ' صفحه (' + (pdfBlob.size / 1048576).toFixed(1) + ' مگابایت)');
          made++;
        }
        if (!made) throw new Error('در این جلسه فایل PDF یا اسلایدی پیدا نشد');
        setStatus('تمام شد ✅ دانلود PDF کامل شد', 100); log('✅ دانلود PDF تمام شد'); document.title = '✅ دانلود PDF تمام شد';
        return true;
              return false;
      };
      if (!urls.length) { if (await makeSlidePdfs()) return; throw new Error('در این جلسه فایل PDF یا اسلایدی پیدا نشد'); }
      const seenNames = new Set();
      urls = urls.filter((x) => { const nm = (x.match(/name=([^&]+)/) || x.match(/([^/]+\.pdf)/i) || [])[1] || x; if (seenNames.has(nm)) return false; seenNames.add(nm); return true; });
      setStatus('دانلود فایل PDF ارائه…', 40);
      let saved = 0;
      for (const url of urls) {
        const cands = [];
        const sm = url.match(/download-url=\/_a7\/([^/]+)\/source\/?&name=([^&]+)/);
        if (sm) {
          const raw = sm[2];
          const dec = safeDec(raw.replace(/\+/g, ' '));
          cands.push('/' + sm[1] + '/source/' + raw + '?download=true',
                     '/' + sm[1] + '/source/' + encodeURIComponent(dec) + '?download=true',
                     '/' + sm[1] + '/source/' + dec.replace(/ /g, '%20') + '?download=true');
        }
        cands.push(safeDec((url.match(/download-url=([^&]+)/) || [])[1] || url), url);
        for (const cand of [...new Set(cands.filter(Boolean))]) {
          try {
            const r = await fetch(new URL(cand, base), { credentials: 'include' });
            if (!r.ok) continue;
            const buf = await r.arrayBuffer();
            if (new TextDecoder().decode(buf.slice(0, 4)) !== '%PDF') continue;
            saveNamed(buf, title + ' - فایل ارائه' + (saved ? ' ' + (saved + 1) : '') + '.pdf');
            log('فایل PDF دانلود شد (' + (buf.byteLength / 1048576).toFixed(1) + ' مگابایت)');
            saved++;
            break;
          } catch (_) {}
        }
      }
      if (!saved) { log('PDF اصل دریافت نشد؛ ساخت PDF از اسلایدها…'); if (await makeSlidePdfs()) return; throw new Error('فایل PDF این جلسه دریافت نشد؛ اینترنت یا نشست دانشگاه را بررسی کنید'); }
      setStatus('تمام شد ✅ دانلود PDF کامل شد (' + saved + ' فایل)', 100); log('✅ دانلود PDF تمام شد'); document.title = '✅ دانلود PDF تمام شد';
      return;
    }

    setStatus('دانلود صدای جلسه…', 15);
    const voipStreams = allStreams.filter(x => x.includes('cameraVoip'));
    const screenStreams = allStreams.filter(x => x.includes('screenshare'));
    const audioCandidates = voipStreams.length ? voipStreams : (screenStreams.length ? [] : [allStreams[0]]);

    const audios = [];
    let audioDone = 0;
    for (let i = 0; i < audioCandidates.length; i += 6) {
      const batch = await Promise.all(audioCandidates.slice(i, i + 6).map(async (st) => {
        const data = await fetchFlv(base + 'output/' + st + '.flv').catch(() => { log('یک بخش صدا دریافت نشد و رد شد: ' + st); return null; });
        audioDone++;
        setStatus('دانلود صدای جلسه… ' + audioDone + '/' + audioCandidates.length + ' بخش', 15 + Math.round(20 * audioDone / Math.max(1, audioCandidates.length)));
        return (data && data.length > 1000 && flvStreamTypes(data).hasAudio)
          ? { name: st, start: streamMap[st] || 0, dur: flvDuration(data), data } : null;
      }));
      audios.push(...batch.filter(Boolean));
    }
    audios.sort((a, b) => a.start - b.start);
    const keptAudios = [];
    for (const a of audios) {
      if (duration > 0 && a.start > duration + 60) continue;
      const sig = (d) => { let h = d.length; for (let i = 0; i < 64; i++) h = (h * 31 + d[Math.floor((i + 0.5) * d.length / 64)]) >>> 0; return d.length + ':' + h; };
      const dup = keptAudios.some(k => Math.abs(k.start - a.start) < 2 && sig(k.data) === sig(a.data));
      if (!dup) keptAudios.push(a);
    }
    if (keptAudios.length !== audios.length) log('بخش‌های صوتی تکراری/خارج از جلسه حذف شد: ' + (audios.length - keptAudios.length));
    audios.length = 0; audios.push(...keptAudios);
    log('صدا: ' + audios.length + ' بخش، ' + (audios.reduce((a, b) => a + b.data.length, 0) / 1048576).toFixed(1) + ' مگابایت');
    const audioEnd = audios.length ? Math.max(...audios.map(a => a.start + (a.dur || 0))) : 0;

    if (audioOnly) {
      if (!audios.length) throw new Error('صدایی برای این جلسه پیدا نشد');
      setStatus('ساخت فایل صوتی…', 60);
      const { ffmpeg, exec } = await createFfmpeg();
      for (let i = 0; i < audios.length; i++) await ffmpeg.writeFile('audio' + i + '.flv', audios[i].data);
      const { aInputs, aFilter } = buildAudioFilter(audios, 0, duration);
      await exec([...aInputs, '-filter_complex', aFilter, '-map', '[aout]', ...(duration > 0 ? ['-t', String(Math.ceil(duration))] : []), '-c:a', 'aac', '-aac_coder', 'fast', '-b:a', highQuality ? '160k' : lowSize ? '64k' : '96k', '-movflags', '+faststart', 'out.m4a']);
      const out = await ffmpeg.readFile('out.m4a');
      const blob = new Blob([out], { type: 'audio/mp4' });
      saveBlob(blob, '.m4a');
      setStatus('تمام شد ✅ صدای جلسه دانلود شد (' + (blob.size / 1048576).toFixed(1) + ' مگابایت)', 100);
      return;
    }

    // حالت اشتراک صفحه (در صورتی که فایل ارائه یا PDF نباشد و استریم screenshare وجود داشته باشد)
    if (!presId && !pdfUrl && screenStreams.length) {
      const screens = [];
      for (const st of screenStreams) {
        const data = await fetchFlv(base + 'output/' + st + '.flv');
        if (data && data.length > 1000 && flvStreamTypes(data).hasVideo) {
          screens.push({ name: st, start: streamMap[st] || 0, data });
        }
      }
      if (screens.length) {
        if (screens.length > 1) {
          log('هشدار: اشتراک صفحه ' + screens.length + ' بخش دارد و فعلاً فقط بخش اول در ویدیو می‌آید');
        }
        setStatus('این جلسه اشتراک صفحه است؛ تبدیل به MP4…', 40);
        const { ffmpeg, exec } = await createFfmpeg();
        await ffmpeg.writeFile('screen0.flv', screens[0].data);
        for (let i = 0; i < audios.length; i++) await ffmpeg.writeFile('audio' + i + '.flv', audios[i].data);

        const { aInputs, aFilter, hasAudioOut } = buildAudioFilter(audios, 1, duration);
        const screenHasAudio = !hasAudioOut && flvStreamTypes(screens[0].data).hasAudio;
        const offsetArgs = screens[0].start > 0.5 ? ['-itsoffset', screens[0].start.toFixed(2)] : [];

        if (hasAudioOut) {
          await exec([
            ...offsetArgs, '-i', 'screen0.flv', ...aInputs,
            '-filter_complex', `[0:v]scale=1280:-2,fps=10,format=yuv420p[vout];${aFilter}`,
            '-map', '[vout]', '-map', '[aout]',
            '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '0', '-g', '250', '-sc_threshold', '0',
            '-c:a', 'aac', '-aac_coder', 'fast', '-b:a', '96k', '-movflags', '+faststart', 'out.mp4'
          ]);
        } else {
          const args = [
            '-i', 'screen0.flv',
            '-vf', 'scale=1280:-2,fps=10,format=yuv420p',
            '-map', '0:v',
            ...(screenHasAudio ? ['-map', '0:a', '-c:a', 'aac', '-aac_coder', 'fast', '-b:a', '96k'] : ['-an']),
            '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '0', '-g', '250', '-sc_threshold', '0',
            '-movflags', '+faststart', 'out.mp4'
          ];
          await exec(args);
        }

        const out = await ffmpeg.readFile('out.mp4');
        const blob = new Blob([out], { type: 'video/mp4' });
        saveBlob(blob);
        setStatus('تمام شد ✅ ویدیو دانلود شد (' + (blob.size / 1048576).toFixed(1) + ' مگابایت)', 100);
        return;
      }
    }

    // خواندن رویدادهای FtContent پیش از اسلایدها (برای استخراج لینک احتمالی PDF و زمان‌بندی تخته)
    let slideChanges = [], shapes = [], ftPdfUrl = null;
    const contentChanges = [], wbPageChanges = [];
    const otherShapeTypes = {};
    const ftCandidates = [...new Set([...ftNames, ...Array.from({ length: 10 }, (_, i) => 'FtContent' + (i + 1))])];
    for (const ftName of ftCandidates) {
      try {
        const ft = await fetchFlv(base + 'output/' + ftName + '.flv');
        if (!ft) continue;
        const parsed = parseFtContent(ft);
        // اگر فایل رویداد وسط جلسه شروع شده باشد، زمان‌هایش نسبت به شروع خودش است
        // و باید به خط زمانی جلسه منتقل شود؛ وگرنه تغییر اسلاید/محتوا زودتر از صدا می‌افتد.
        const ftOffset = (ftStartMap && ftStartMap[ftName]) || 0;
        const ftMaxT = Math.max(0,
          ...(parsed.slideChanges || []).map(c => c.t),
          ...(parsed.contentChanges || []).map(c => c.t),
          ...(parsed.wbPageChanges || []).map(c => c.t),
          ...(parsed.shapes || []).map(s => s.t));
        if (ftOffset > 5 && ftMaxT + ftOffset <= duration + 30) {
          for (const c of parsed.slideChanges) c.t += ftOffset;
          for (const c of parsed.contentChanges || []) c.t += ftOffset;
          for (const c of parsed.wbPageChanges || []) c.t += ftOffset;
          for (const s of parsed.shapes) s.t += ftOffset;
          log('جابه‌جایی زمانی ' + ftName + ': +' + Math.round(ftOffset) + ' ثانیه (شروع فایل رویداد در جلسه)');
        } else if (ftOffset > 5) {
          log('شروع ' + ftName + ' در فهرست جلسه ' + Math.round(ftOffset) + ' ثانیه است ولی جابه‌جایی اعمال نشد (رویدادها از مدت جلسه جلو می‌زنند)');
        }
        slideChanges.push(...parsed.slideChanges);
        shapes.push(...parsed.shapes);
        if (parsed.pdfUrl) ftPdfUrl = parsed.pdfUrl;
        contentChanges.push(...(parsed.contentChanges || []));
        wbPageChanges.push(...(parsed.wbPageChanges || []));
        for (const [k, v] of Object.entries(parsed.otherShapeTypes || {})) {
          otherShapeTypes[k] = (otherShapeTypes[k] || 0) + v;
        }
      } catch (e) { log('تخته (' + ftName + ') خوانده نشد: ' + e.message); }
    }
    slideChanges.sort((a, b) => a.t - b.t);
    contentChanges.sort((a, b) => a.t - b.t);
    wbPageChanges.sort((a, b) => a.t - b.t);
    shapes.sort((a, b) => a.t - b.t);
    const lastEventT = Math.max(0, ...slideChanges.map(c => c.t), ...contentChanges.map(c => c.t));
    if (audioEnd > 60 && duration > audioEnd + 120 && lastEventT <= audioEnd + 120) {
      log('مدت جلسه از ' + Math.round(duration / 60) + ' به ' + Math.round(audioEnd / 60) + ' دقیقه اصلاح شد (پایان واقعی صدا و اسلاید)');
      duration = audioEnd;
    }
    const effectivePdfUrl = pdfUrl || ftPdfUrl;
    log('اطلاعات اسلاید: presId=' + (presId || 'ندارد') + ' | pdfUrl=' + (effectivePdfUrl || 'ندارد'));
    log('تشخیص فایل‌های ارائه: ' + (presIds || []).join('، ') + ' | نوع محتواها: ' + JSON.stringify(ctMap) +
      ' | نگاشت محتوا به فایل: ' + JSON.stringify(ctPresMap) + ' | تغییر محتوای فعال: ' + contentChanges.map(c => Math.round(c.t) + 'ث←' + c.ctID).join('، '));

    const screens = [];
    for (const st of screenStreams) {
      const data = await fetchFlv(base + 'output/' + st + '.flv');
      if (data && data.length > 1000 && flvStreamTypes(data).hasVideo) {
        screens.push({ name: st, start: streamMap[st] || 0, dur: flvDuration(data), data });
      }
    }
    if (screens.length) log('اشتراک صفحه: ' + screens.length + ' بخش، شروع‌ها: ' + screens.map(s => Math.round(s.start)).join('، '));

    // دریافت اسلایدها (PDF یا SWF)
    const slides = [];
    let slideSource = 'none';
    let swfStart = 0;

    if (effectivePdfUrl) {
      try {
        for (let w = 0; w < 50 && !window.pdfjsLib; w++) await new Promise(r => setTimeout(r, 200));
        if (!window.pdfjsLib) throw new Error('کتابخانه PDF بارگذاری نشد');
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.js');
        setStatus('در حال خواندن PDF جلسه…', 35);
        const direct = decodeURIComponent((effectivePdfUrl.match(/download-url=([^&]+)/) || [])[1] || effectivePdfUrl);
        let pdfData = null;
        const shareMatch = effectivePdfUrl.match(/download-url=\/_a7\/([^/]+)\/source\/?&name=([^&]+)/);
        const pdfCandidates = [];
        if (shareMatch) {
          const rawName = shareMatch[2];
          const decodedName = decodeURIComponent(rawName.replace(/\+/g, ' '));
          pdfCandidates.push('/' + shareMatch[1] + '/source/' + rawName + '?download=true');
          pdfCandidates.push('/' + shareMatch[1] + '/source/' + encodeURIComponent(decodedName) + '?download=true');
          pdfCandidates.push('/' + shareMatch[1] + '/source/' + decodedName.replace(/ /g, '%20') + '?download=true');
        }
        pdfCandidates.push(direct, effectivePdfUrl);
        for (const candidate of [...new Set(pdfCandidates.filter(Boolean))]) {
          try {
            const r = await fetch(new URL(candidate, base), { credentials: 'include' });
            if (!r.ok) { log('دریافت PDF ناموفق (' + r.status + '): ' + candidate); continue; }
            const buf = await r.arrayBuffer();
            if (new TextDecoder().decode(buf.slice(0, 4)) === '%PDF') {
              pdfData = buf;
              break;
            }
            log('پاسخ دریافتی PDF نبود: ' + candidate);
          } catch (e) {
            log('خطای ارتباط هنگام دریافت PDF (' + e.message + '): ' + candidate);
          }
        }
        if (!pdfData) throw new Error('فایل دریافت‌شده PDF معتبر نیست');
        const pdf = await window.pdfjsLib.getDocument({ data: pdfData }).promise;
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const vp1 = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: 1280 / (vp1.width || 1280) });
          const c = document.createElement('canvas');
          c.width = Math.round(vp.width);
          c.height = Math.round(vp.height);
          await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
          slides.push(c);
        }
        slideSource = 'pdf';
        log('PDF خوانده شد: ' + slides.length + ' صفحه');
      } catch (e) { log('PDF خوانده نشد: ' + e.message); }
    }

    if (Object.keys(ctPdfMap || {}).length && !window.pdfjsLib) {
      for (let w = 0; w < 50 && !window.pdfjsLib; w++) await new Promise(r => setTimeout(r, 200));
      if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.js');
    }
    const pdfDecks = {};
    for (const [ct, url] of Object.entries(ctPdfMap || {})) {
      if (url === effectivePdfUrl) { pdfDecks[ct] = slides; continue; }
      try {
        const direct2 = decodeURIComponent((url.match(/download-url=([^&]+)/) || [])[1] || url);
        const sm = url.match(/download-url=\/_a7\/([^/]+)\/source\/?&name=([^&]+)/);
        const cands = [];
        if (sm) cands.push('/' + sm[1] + '/source/' + sm[2] + '?download=true');
        cands.push(direct2, url);
        let data2 = null;
        for (const cand of [...new Set(cands.filter(Boolean))]) {
          try {
            const r = await fetch(new URL(cand, base), { credentials: 'include' });
            if (!r.ok) continue;
            const buf = await r.arrayBuffer();
            if (new TextDecoder().decode(buf.slice(0, 4)) === '%PDF') { data2 = buf; break; }
          } catch (_) {}
        }
        if (!data2) continue;
        const pdf2 = await window.pdfjsLib.getDocument({ data: data2 }).promise;
        const deck2 = [];
        for (let i = 1; i <= pdf2.numPages; i++) {
          const page = await pdf2.getPage(i);
          const vp1 = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: 1280 / (vp1.width || 1280) });
          const c = document.createElement('canvas');
          c.width = Math.round(vp.width); c.height = Math.round(vp.height);
          await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
          deck2.push(c);
        }
        if (deck2.length) { pdfDecks[ct] = deck2; log('PDF محتوای ' + ct + ': ' + deck2.length + ' صفحه'); }
      } catch (e) { log('PDF محتوای ' + ct + ' خوانده نشد: ' + e.message); }
    }

    const deckSlides = {};
    if (presId || Object.keys(ctPresMap || {}).length) {
     for (const deckId of [...new Set([presId, ...Object.values(ctPresMap || {})])]) {
      const deck = [];
      const slidesRef = slides;
      const pushSlide = (c) => { deck.push(c); if (deckId === presId && slideSource === 'none') slidesRef.push(c); };
      let started = false;
      let missingRun = 0;
      let invalidRun = 0;
      const maxEventIndex = slideChanges.length ? Math.max(...slideChanges.map(c => c.index)) : 0;
      const maxN = Math.min(400, Math.max(60, maxEventIndex + 5));
      const placeholder = () => { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1280, 720); return c; };
      for (let n = 0; n < maxN; n++) {
        let r = null;
        try { r = await fetch(u.origin + '/_a7/' + deckId + '/default/data/slide' + n + '.swf', { credentials: 'include' }); } catch (_) {}
        if (!r || !r.ok) {
          if (n === 0 && !started) { swfStart = 1; continue; }
          if (!started) continue;
          missingRun++;
          if (n <= maxEventIndex) pushSlide(placeholder());
          if (missingRun >= 3) break;
          continue;
        }
        started = true;
        missingRun = 0;
        setStatus('گرفتن اسلاید ' + (deck.length + 1) + '…', 20 + Math.min(30, slides.length));
        try {
          pushSlide(await slideSwfToCanvas(await r.arrayBuffer()));
        } catch (e) {
          invalidRun++;
          pushSlide(placeholder());
          if (invalidRun >= 3 && n > maxEventIndex) break;
        }
      }
      if (deck.length) { deckSlides[deckId] = deck; slideSource = 'swf'; log('فایل ارائه ' + deckId + ': ' + deck.length + ' اسلاید'); }
         }
    }

    if (!slides.length) {
      log('اسلایدی نیست؛ ویدیو با صفحهٔ ساده ساخته می‌شود');
      const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
      const g = c.getContext('2d');
      g.fillStyle = '#111827'; g.fillRect(0, 0, 1280, 720);
      g.fillStyle = '#fff'; g.font = '36px Tahoma'; g.textAlign = 'center';
      g.fillText(title, 640, 360);
      slides.push(c);
    }
    log(slides.length + ' اسلاید آماده شد');

    setStatus('بارگذاری موتور تبدیل ویدیو…', 55);
    const { ffmpeg, exec } = await createFfmpeg();

    slideChanges.sort((a, b) => a.t - b.t);
    slideChanges = slideChanges.filter((c, i) => i === 0 || c.index !== slideChanges[i - 1].index || c.t - slideChanges[i - 1].t > 1);
    shapes.sort((a, b) => a.t - b.t);
    if (!slideChanges.length || slideChanges[0].t > 0) {
      const defaultIdx = (slideSource === 'swf' && swfStart === 0 && slideChanges.some(c => c.index === 0)) ? 0 : 1;
      slideChanges.unshift({ t: 0, index: defaultIdx });
    }
    log('رویدادهای تخته: ' + shapes.length + ' خط، تغییر اسلاید: ' + slideChanges.length);
    log('تشخیص هم‌زمانی: شروع بخش‌های صدا (ثانیه): ' + audios.map(a => a.start.toFixed(1)).join('، ') +
      ' | اولین تغییر اسلاید: ' + (slideChanges.length ? slideChanges[0].t.toFixed(1) : 'ندارد') +
      ' | شروع FtContent: ' + ftNames.map(n => n + '=' + (ftStartMap && ftStartMap[n] != null ? ftStartMap[n].toFixed(1) : '?')).join('، '));

    // تعیین مبنای اندیس اسلاید (0-based یا 1-based)
    // slideIndex در رویدادها برابر شماره فایل اسلاید است (slideIndex=1 یعنی slide1.swf)
    // در حالت PDF شماره صفحه (tPgNum) از ۱ شروع می‌شود، مگر اینکه رویدادی با صفحهٔ ۰ دیده شود؛
    // اصلاح v0.5.5 مخصوص اسلایدهای SWF بود و نباید شماره‌گذاری PDF را جابه‌جا کند.
    const indexBase = slideSource === 'swf' ? swfStart
      : (slideSource === 'pdf' && !slideChanges.some(c => c.index === 0) ? 1 : 0);
    const idxValues = slideChanges.map(c => c.index);
    log('منبع اسلاید: ' + slideSource + ' | تعداد: ' + slides.length +
      ' | بازهٔ شماره اسلاید در رویدادها: ' + Math.min(...idxValues) + ' تا ' + Math.max(...idxValues) +
      ' | مبنای اندیس: ' + indexBase);
    if (Object.keys(otherShapeTypes).length) {
      log('ابزارهای غیرقلم روی تخته (فعلاً رسم نمی‌شوند): ' +
        Object.entries(otherShapeTypes).map(([k, v]) => k + '×' + v).join('، '));
    }

    const total = duration > 0 ? duration : 3600;
    log('خط زمانی اسلایدها: ' + slideChanges.slice(0, 60).map(c => Math.round(c.t) + 'ث←' + c.index).join('، ') +
      (slideChanges.length > 60 ? ' …' : '') + ' | آخرین تغییر: ' + Math.round(slideChanges[slideChanges.length - 1].t) + ' از ' + Math.round(total) + ' ثانیه');

    // کوانتیزه‌کردن زمان قلم تخته به گام‌های 0.5 ثانیه برای جلوگیری از افت فریم و مصرف بیش‌ازحد حافظه
    const quantizedShapeTimes = shapes.map(s => Math.round(s.t * 2) / 2);
    const screenBounds = [];
    for (const s of screens) { for (let t = s.start; t < s.start + s.dur; t += 2) screenBounds.push(Math.round(t * 2) / 2); screenBounds.push(s.start + s.dur); }
    const rawBounds = [...new Set([0, ...slideChanges.map(c => c.t), ...contentChanges.map(c => c.t), ...wbPageChanges.map(c => c.t), ...quantizedShapeTimes, ...screenBounds, total])]
      .filter(t => t >= 0 && t <= total)
      .sort((a, b) => a - b);

    const segs = [];
    for (let i = 0; i < rawBounds.length - 1; i++) {
      const t = rawBounds[i];
      const next = rawBounds[i + 1];
      const dur = next - t;
      if (dur <= 0) continue;
      if (dur < 0.2 && segs.length > 0) {
        segs[segs.length - 1].dur += dur;
        continue;
      }
      let ct = null, wbPage = 0;
      for (const c of contentChanges) if (c.t <= t + 0.001) ct = c.ctID;
      let idx = slideChanges[0].index;
      for (const c of slideChanges) if (c.t <= t + 0.001 && (ct == null || c.ctID == null || c.ctID === ct)) idx = c.index;
      for (const c of wbPageChanges) if (c.t <= t + 0.001) wbPage = c.page;
      const scr = screens.find(s => t >= s.start - 0.5 && t < s.start + s.dur);
      const isScreen = !!scr && !(ctMap && (ctMap[ct] === 'wb' || ctMap[ct] === 'document'));
      segs.push({ t, dur, idx, ct, wbPage, isWb: ctMap && ctMap[ct] === 'wb', isScreen, screen: scr });
    }
    if (!segs.length) segs.push({ t: 0, dur: total, idx: slideChanges[0].index });

    let list = '';
    let lastFrameName = null;
    let lastFrameKey = null;
    let frameCount = 0;

    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      const deck = pdfDecks[seg.ct] || (ctPresMap && deckSlides[ctPresMap[seg.ct]]) || slides;
      const slideArrIdx = Math.max(0, Math.min(deck.length - 1, seg.idx - indexBase));
      const latest = {};
      for (const sh of shapes) {
        const match = seg.isWb ? (sh.ctID === seg.ct && sh.page === seg.wbPage) : (sh.page === seg.idx && (sh.ctID == null || seg.ct == null || sh.ctID === seg.ct));
        if (match && sh.t <= seg.t + 0.05) latest[sh.ctID + ':' + sh.page + ':' + sh.id] = sh;
      }
      const shapeKeys = Object.values(latest).map(sh => sh.id + '@' + sh.t).join(',');
      const frameKey = (seg.isScreen ? 'scr' + seg.screen.name + ':' + Math.round(seg.t) : seg.isWb ? 'wb' + seg.ct + ':' + seg.wbPage : 'ct' + seg.ct + ':' + (ctPresMap && ctPresMap[seg.ct] || 'main') + ':' + slideArrIdx) + '|' + shapeKeys;

      let frameName;
      if (frameKey === lastFrameKey && lastFrameName) {
        frameName = lastFrameName;
      } else {
        const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1280, 720);
        let img = seg.isWb ? null : deck[slideArrIdx];
        if (seg.isScreen) {
          try {
            await ffmpeg.writeFile('screen-cur.flv', seg.screen.data);
            await exec(['-ss', String(Math.max(0, seg.t - seg.screen.start)), '-i', 'screen-cur.flv', '-frames:v', '1', '-update', '1', '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2', 'screen-frame.png']);
            const pngData = await ffmpeg.readFile('screen-frame.png');
            img = await createImageBitmap(new Blob([pngData], { type: 'image/png' }));
          } catch (e) { log('قاب اشتراک صفحه در ثانیه ' + Math.round(seg.t) + ' گرفته نشد'); }
        }
        if (img) {
          const scale = Math.min(1280 / img.width, 720 / img.height);
          const dw = img.width * scale, dh = img.height * scale;
          ctx.drawImage(img, (1280 - dw) / 2, (720 - dh) / 2, dw, dh);
        }
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        for (const sh of Object.values(latest)) {
          ctx.strokeStyle = '#' + (sh.col >>> 0).toString(16).padStart(6, '0');
          ctx.lineWidth = Math.max(2, (sh.weight || 2) * 1.5);
          ctx.beginPath();
          sh.pts.forEach((pt, j) => {
            const px = (sh.x + pt.x * sh.w) * 1280 / (seg.isWb ? 800 : 1707);
            const py = (sh.y + pt.y * sh.h) * 720 / (seg.isWb ? 600 : 960);
            j ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
          });
          ctx.stroke();
        }
        const png = new Uint8Array(await (await new Promise(r => canvas.toBlob(r, 'image/png'))).arrayBuffer());
        frameName = 'frame' + frameCount + '.png';
        frameCount++;
        await ffmpeg.writeFile(frameName, png);
        lastFrameKey = frameKey;
        lastFrameName = frameName;
      }
      list += "file '" + frameName + "'\nduration " + seg.dur.toFixed(2) + '\n';
      if (i % 20 === 0) setStatus('آماده‌سازی قاب‌ها… ' + i + '/' + segs.length, 55 + Math.round(10 * i / segs.length));
    }
    list += "file '" + lastFrameName + "'\n";

    await ffmpeg.writeFile('list.txt', new TextEncoder().encode(list));
    for (let i = 0; i < audios.length; i++) await ffmpeg.writeFile('audio' + i + '.flv', audios[i].data);

    setStatus('ساخت MP4… (ممکن است چند دقیقه طول بکشد)', 65);
    const { aInputs, aFilter, hasAudioOut } = buildAudioFilter(audios, 1, duration);
    const filterComplex = '[0:v]scale=' + (lowSize ? '854' : '1280') + ':-2,format=yuv420p[vout]' + (hasAudioOut ? ';' + aFilter : '');
    const args = [
      '-f', 'concat', '-safe', '0', '-i', 'list.txt',
      ...aInputs,
      '-filter_complex', filterComplex,
      '-map', '[vout]',
      ...(hasAudioOut ? ['-map', '[aout]', '-c:a', 'aac', '-aac_coder', 'fast', '-b:a', '96k'] : ['-an']),
      '-vsync', 'vfr', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', lowSize ? '32' : highQuality ? '18' : '23', '-bf', '0', '-g', '1000', '-sc_threshold', '0',
      '-force_key_frames', 'expr:gte(t,n_forced*10)', '-video_track_timescale', '1000',
      ...(duration > 0 ? ['-t', String(Math.ceil(duration))] : []),
      '-movflags', '+faststart', 'out.mp4'
    ];
    await exec(args);

    const out = await ffmpeg.readFile('out.mp4');
    const blob = new Blob([out], { type: 'video/mp4' });
    saveBlob(blob);
    setStatus('تمام شد ✅ ویدیو دانلود شد (' + (blob.size / 1048576).toFixed(1) + ' مگابایت)', 100);
  } catch (e) {
    setStatus('خطا: ' + (e && e.message ? e.message : String(e)), 0);
  }
})();

// --- AMF0 + FtContent (زمان‌بندی اسلاید و تخته سفید) ---
function amfReader(buf) {
  let i = 0;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const dec = new TextDecoder();
  function val() {
    if (i >= buf.length) return null;
    const t = buf[i++];
    if (t === 0) { const v = dv.getFloat64(i); i += 8; return v; }
    if (t === 1) return !!buf[i++];
    if (t === 2) { const n = dv.getUint16(i); i += 2; const v = dec.decode(buf.slice(i, i + n)); i += n; return v; }
    if (t === 12) { const n = dv.getUint32(i); i += 4; const v = dec.decode(buf.slice(i, i + n)); i += n; return v; }
    if (t === 5 || t === 6 || t === 13) return null;
    if (t === 7) { i += 2; return null; }
    if (t === 3 || t === 8) {
      if (t === 8) i += 4;
      const o = {};
      while (i + 2 <= buf.length) {
        const n = dv.getUint16(i); i += 2;
        if (!n) { i++; break; }
        const k = dec.decode(buf.slice(i, i + n)); i += n;
        o[k] = val();
      }
      return o;
    }
    if (t === 10) { const n = dv.getUint32(i); i += 4; return Array.from({ length: n }, val); }
    if (t === 11) { i += 10; return null; }
    throw new Error('AMF type ' + t);
  }
  return { val, done: () => i >= buf.length };
}

function parseFtContent(buf) {
  const slideChanges = [];
  const contentChanges = [], wbPageChanges = [];
  let curCt = null;
  const shapes = []; // {t, page, id, pts, col, weight}
  const otherShapeTypes = {}; // ابزارهای تخته غیر از قلم (متن، شکل و…) که فعلاً رسم نمی‌شوند
  let pdfUrl = null;
  let off = 13;
  while (off + 11 <= buf.length) {
    const type = buf[off];
    const size = (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3];
    const ts = ((buf[off + 4] << 16) | (buf[off + 5] << 8) | buf[off + 6]) + buf[off + 7] * 16777216;
    if (off + 11 + size > buf.length) break;
    const data = buf.slice(off + 11, off + 11 + size);
    off += 11 + size + 4;
    if (type !== 18) continue;
    try {
      const r = amfReader(data);
      const vals = [];
      while (!r.done()) vals.push(r.val());
      const ev = vals[2], changes = Array.isArray(vals[3]) ? vals[3] : [];
      if (ev === 'setContentSo') for (const c of changes) if (c.name === 'ctID' && typeof c.newValue === 'number') { curCt = c.newValue; contentChanges.push({ t: ts / 1000, ctID: curCt }); }
      if (ev === 'setWBSo') for (const c of changes) if (c.name === 'currentPage' && typeof c.newValue === 'number') wbPageChanges.push({ t: ts / 1000, page: c.newValue });
      if (typeof ev === 'string' && ev !== 'setPdfContentSo' && ev !== 'setPptLoaderSo' && !ev.startsWith('set_WB_So_')) {
        for (const c of changes) {
          if (['slideIndex', 'currentSlideIndex', 'pageIndex', 'currentPageIndex', 'anyChangeSlideIndex'].includes(c.name) && typeof c.newValue === 'number') {
            slideChanges.push({ t: ts / 1000, index: c.newValue, ctID: curCt });
          } else if (typeof c.newValue === 'string') {
            const m = c.newValue.match(/tPgNum-(\d+)/);
            if (m) slideChanges.push({ t: ts / 1000, index: parseInt(m[1], 10), ctID: curCt });
          }
        }
      }
      if (ev === 'setPdfContentSo') {
        for (const c of changes) {
          if (c.name === 'memento' && typeof c.newValue === 'string') {
            const m = c.newValue.match(/tPgNum-(\d+)/);
            if (m) slideChanges.push({ t: ts / 1000, index: parseInt(m[1], 10), ctID: curCt });
          }
          if (typeof c.newValue === 'string' && (/\.pdf(\?|$)/i.test(c.newValue) || c.name === 'downloadUrl' || c.name === 'theUrl')) {
            if (/^(\/|https?:)/i.test(c.newValue)) pdfUrl = c.newValue;
          }
        }
      } else if (ev === 'setPptLoaderSo') {
        for (const c of changes) {
          if (c.name === 'slideIndex' && typeof c.newValue === 'number') {
            slideChanges.push({ t: ts / 1000, index: c.newValue, ctID: curCt });
          }
        }
      } else if (typeof ev === 'string' && ev.startsWith('set_WB_So_')) {
        const page = parseInt(ev.slice(10), 10);
        for (const c of changes) {
          const nv = c.newValue;
          if (nv && nv.type === 'pencil' && Array.isArray(nv.pts)) {
            shapes.push({
              t: ts / 1000, page, id: String(c.name),
              pts: nv.pts, col: nv.strokeCol || 0, weight: nv.strokeWeight || 2, ctID: curCt,
              x: nv.x || 0, y: nv.y || 0, w: nv.width || 0, h: nv.height || 0
            });
          } else if (nv && typeof nv.type === 'string') {
            otherShapeTypes[nv.type] = (otherShapeTypes[nv.type] || 0) + 1;
          } else if (!nv) {
            otherShapeTypes['حذف/پاک‌کردن'] = (otherShapeTypes['حذف/پاک‌کردن'] || 0) + 1;
          }
        }
      }
    } catch (_) {}
  }
  return { slideChanges, shapes, pdfUrl, contentChanges, wbPageChanges, otherShapeTypes };
}
