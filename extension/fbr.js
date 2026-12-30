document.getElementById('ver') && (document.getElementById('ver').textContent = chrome.runtime.getManifest().version);
"use strict";
const $=s=>document.querySelector(s), view=a=>new DataView(a.buffer,a.byteOffset,a.length);
const u32=(a,p)=>view(a).getUint32(p,true), u64=(a,p)=>Number(view(a).getBigUint64(p,true));
const str=a=>new TextDecoder().decode(a), enc=s=>new TextEncoder().encode(s);
const check=x=>{if(!x)throw Error("فایل ناقص است یا از نوع FlashBack 5 با تصویر MPEG-4 نیست.")};
function unpack(bytes,max){
 const z=new pako.Inflate({chunkSize:65536}),chunks=[];
 let len=0;
 z.onData=a=>{len+=a.length;check(len<=max);chunks.push(a)};
 // A FlashBack directory may be followed by padding or the file footer.
 z.onEnd=code=>{check(!code)};
 const ok=z.push(bytes,true);
 check(ok&&z.ended);
 return join(chunks);
}
function join(arr){
 const out=new Uint8Array(arr.reduce((n,x)=>n+x.length,0));
 let p=0;for(const a of arr){out.set(a,p);p+=a.length}return out;
}
function parse(b){
 check(b.length>1024&&str(b.slice(-4))==="ELBB"&&str(b.slice(0,1024)).includes("MPEG"));
 const p=b.length-66, at=u64(b,p), size=u32(b,p+8), cat=u64(b,p+16);
 check(at>0&&at<cat&&cat<p&&size<=4000000);
 const fat=unpack(b.subarray(at,cat-8),size), dir=unpack(b.subarray(cat,p-16),500000);
 check(dir.length%143===0);
 const entries=new Map();
 for(let i=0;i<dir.length;i+=143){
  const key=str(dir.subarray(i,i+128)).split("\0")[0].replaceAll("\\","-");
  entries.set(key,[u32(dir,i+128),u64(dir,i+132)]);
 }
 function read(name){
  check(entries.has(name));
  let [n,s]=entries.get(name);check(s>=12&&s<=b.length);
  const pages=new Uint8Array(s),seen=new Set();
  for(let off=0;off<s;off+=1024){
   check(n>=2&&n*4+4<=fat.length&&!seen.has(n)&&n*1024<at);
   seen.add(n);pages.set(b.subarray(n*1024,n*1024+Math.min(1024,s-off)),off);
   n=u32(fat,n*4);
  }
  const count=u32(pages,s-12),len=u64(pages,s-8),table=s-12-24*count;
  check(count>0&&count<200000&&len>0&&len<=550000000&&table>0);
  const out=new Uint8Array(len);
  let end=0;
  for(let j=table;j<s-12;j+=24){
   const pos=u64(pages,j),sz=u32(pages,j+8),start=u64(pages,j+12),span=u32(pages,j+20);
   check(pos===end&&sz<=131072&&start+span<=table&&span>8&&str(pages.subarray(start+span-4,start+span))==="FBLC");
   const chunk=unpack(pages.subarray(start,start+span-8),sz);
   check(chunk.length===sz);out.set(chunk,pos);end+=sz;
  }
  check(end===len);return out;
 }
 return {read,audio:[...entries.keys()].filter(k=>/^sounds-\d+\.mp3$/i.test(k)).sort()};
}
// Construct Matroska SimpleBlocks with the original irregular millisecond timestamps.
function be(n,w=1){const a=new Uint8Array(w);for(let i=w-1;i>=0;i--){a[i]=n%256;n=Math.floor(n/256)}return a}
function header(id,size){
 let w=1;while(size>=2**(7*w)-1)w++;
 return join([be(id,Math.ceil(Math.log2(id+1)/8)),be(2**(7*w)+size,w)]);
}
const el=(id,...body)=>{const v=join(body);return join([header(id,v.length),v])};
function dimensions(v){
 let i=0;while(i<512&&!(v[i]===0&&v[i+1]===0&&v[i+2]===1&&(v[i+3]&240)===32))i++;
 check(i<512);let bit=(i+4)*8;
 function get(n){let r=0;while(n--){r=r*2+((v[bit>>3]>>(7-bit%8))&1);bit++}return r}
 get(9);if(get(1))get(7);
 if(get(4)===15)get(16);
 if(get(1)){get(3);if(get(1))get(79)}
 check(get(2)===0);get(1);const res=get(16);get(1);
 if(get(1))get(Math.max(1,Math.ceil(Math.log2(res))));
 get(1);const w=get(13);get(1);const h=get(13);
 check(w>0&&h>0&&w*h<=17000000);return [w,h];
}
function mkv(v,idx){
 const [w,h]=dimensions(v);check(idx.length%20===0);
 const ebml=el(0x1a45dfa3,el(0x4286,be(1)),el(0x42f7,be(1)),el(0x42f2,be(4)),el(0x42f3,be(8)),el(0x4282,enc("matroska")),el(0x4287,be(4)),el(0x4285,be(2)));
 const dur=new Uint8Array(8);view(dur).setFloat64(0,u32(idx,idx.length-20)+125);
 const info=el(0x1549a966,el(0x2ad7b1,be(1000000,3)),el(0x4489,dur),el(0x4d80,enc("FBR")),el(0x5741,enc("FBR")));
 const track=el(0x1654ae6b,el(0xae,el(0xd7,be(1)),el(0x73c5,be(1)),el(0x83,be(1)),el(0x86,enc("V_MPEG4/ISO/ASP")),el(0xe0,el(0xb0,be(w,2)),el(0xba,be(h,2)))));
 const parts=[ebml,be(0x18538067,4),new Uint8Array([1,255,255,255,255,255,255,255]),info,track];
 let last=-1;
 for(let i=0;i<idx.length;i+=20){
  const t=u32(idx,i),off=u64(idx,i+4),size=u32(idx,i+12),flag=u32(idx,i+16);
  check(t>last&&t<86400000&&off+size<=v.length);last=t;
  const time=el(0xe7,be(t,4)),block=header(0xa3,4+size);
  parts.push(header(0x1f43b675,time.length+block.length+4+size),time,block,new Uint8Array([129,0,0,flag&1?128:0]),v.subarray(off,off+size));
 }
 return join(parts);
}

let worker=null,outputURL="",remote=null,controller=null;
const state=(msg,pct)=>{$("#status").textContent=msg;$("#bar").value=pct};
const ui=$("#convert");
async function run(){
 let file=$("#file").files[0];
 if(!file&&!remote)return;
 ui.disabled=true;$("#cancel").hidden=false;$("#file").disabled=true;$("#download").hidden=true;
 if(outputURL)URL.revokeObjectURL(outputURL);
 controller=new AbortController();
 try{
  let name=file?.name||decodeURIComponent(remote.pathname.split("/").pop());
  if(!file){
   state("در حال دریافت فایل از دانشگاه…",0);
   file=await receive(remote.href,controller.signal);
  }
  if(file.size>500000000)throw Error("حجم فایل بیشتر از ۵۰۰ مگابایت است.");
  state("خواندن فهرست فریم‌ها…",6);
  const bytes=new Uint8Array(await file.arrayBuffer());controller.signal.throwIfAborted();const m=parse(bytes);
  check(m.audio.length<=4);
  const ff=worker=new FFmpegWASM.FFmpeg();
  let errors=[];
  ff.on("log",({message})=>{if(/error|invalid|failed/i.test(message))errors.push(message)});
  ff.on("progress",({progress})=>{if(progress>=0&&progress<=1)state("در حال تبدیل ویدئو · "+Math.floor(progress*100)+"٪",30+progress*69)});
  await ff.load({coreURL:chrome.runtime.getURL("lib/ffmpeg-core.js"),wasmURL:chrome.runtime.getURL("lib/ffmpeg-core.wasm")});
  controller.signal.throwIfAborted();state("آماده‌سازی تصویر و زمان‌بندی اسلایدها…",12);
  await ff.writeFile("v.mkv",mkv(m.read("video1.dat"),m.read("video1.idx")));
  const args=["-i","v.mkv"];
  for(const [i,k] of m.audio.entries()){
   state("خواندن صدای "+(i+1)+" از "+m.audio.length,20+i*2);
   await ff.writeFile(i+".mp2",m.read(k));args.push("-i",i+".mp2");
  }
  if(m.audio.length>1){
   const mix=m.audio.map((_,i)=>"["+(i+1)+":a]").join("")+"amix=inputs="+m.audio.length+":duration=longest:normalize=0,alimiter=limit=0.95:level=false[a]";
   args.push("-filter_complex",mix,"-map","0:v","-map","[a]");
  }else if(m.audio.length)args.push("-map","0:v","-map","1:a");
  if($("#preview").checked)args.push("-t","10");
  args.push("-vf",($("#preview").checked?"fps=8,tpad=stop_mode=clone:stop_duration=10,":"")+"scale='min(1440,iw)':-2:flags=fast_bilinear,format=yuv420p","-vsync","vfr",...($("#preview").checked?[]:["-enc_time_base","1:1000","-force_key_frames","expr:gte(t,n_forced*5)"]),"-c:v","libx264","-preset","ultrafast","-crf","22","-threads","1","-c:a","aac","-b:a","96k","-movflags","+faststart","out.mp4");
  state("در حال تبدیل روی همین دستگاه؛ این صفحه را باز نگه دار.",30);
  if(await ff.exec(args)!==0)throw Error(errors.slice(-2).join(" ")||"تبدیل انجام نشد. حافظهٔ آزاد مرورگر را بررسی کن.");
  controller.signal.throwIfAborted();const data=await ff.readFile("out.mp4");check(data.length>128&&str(data.slice(4,8))==="ftyp");
  const a=$("#download");a.href=outputURL=URL.createObjectURL(new Blob([data],{type:"video/mp4"}));
  a.download=name.replace(/\.fbr$/i,"").replace(/[\\/:*?"<>|]/g,"_")+($("#preview").checked?"-preview":"")+".mp4";
  a.hidden=false;ui.textContent="تبدیل دوباره";state("آمادهٔ ذخیره · "+(data.length/1048576).toFixed(1)+" مگابایت",100);
 }catch(e){state(controller.signal.aborted?"تبدیل متوقف شد.":String(e.message||e),0)}
 finally{controller?.abort();worker?.terminate();worker=null;ui.disabled=false;$("#cancel").hidden=true;$("#file").disabled=false;$("#preview").disabled=false}
}
ui.onclick=()=>{if($("#file").files.length||remote){$("#preview").disabled=true;run()}};
$("#cancel").onclick=()=>{controller?.abort();worker?.terminate()};
$("#file").onchange=()=>{ui.disabled=!$("#file").files.length&&!remote;state($("#file").files[0]?.name||"فایل را انتخاب کن",0)};
try{
 const url=new URL(location.hash.slice(1));
 if(url.origin==="https://vu.um.ac.ir"&&url.pathname.startsWith("/pluginfile.php/")&&/\.fbr$/i.test(url.pathname)&&!url.username&&!url.password){
  remote=url;ui.disabled=false;
  $("#file").hidden=true;
  $("#guide").textContent="جلسه از آموزش مجازی انتخاب شد. برای دریافت و ساخت ویدئو «شروع تبدیل» را بزن.";
  $("#session").textContent=decodeURIComponent(url.pathname.split("/").pop());
  state("آمادهٔ دریافت",0);
 }
}catch{}


async function receive(url,signal){
 const limit=500000000,step=2097152;
 let total=0,done=0,next=1,etag="";
 const chunks=[];
 async function part(i){
  const start=i*step,end=Math.min(start+step,total||limit)-1;
  for(let attempt=0;attempt<4;attempt++){
   signal.throwIfAborted();
   const stop=new AbortController(),cancel=()=>stop.abort();
   signal.addEventListener("abort",cancel,{once:true});
   const timeout=setTimeout(cancel,85000);
   try{
    const r=await fetch(url,{credentials:"include",redirect:"error",cache:"no-store",headers:{Range:"bytes="+start+"-"+end},signal:stop.signal});
    if(r.status>=500)throw Error("server");
    if(!r.ok||/text\/html/.test(r.headers.get("Content-Type")||"")){
     throw new RangeError("دسترسی به فایل ممکن نشد. ورود به VU را بررسی کن.");
    }
    if(+r.headers.get("Content-Length")>limit)throw new RangeError("حجم فایل بیشتر از ۵۰۰ مگابایت است.");
    if(!i&&r.status===200){chunks[0]=await r.blob();return}
    const m=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.headers.get("Content-Range")||"");
    if(!m||r.status!==206||Number(m[1])!==start||Number(m[2])!==Math.min(end,+m[3]-1)||+m[3]>limit||(total&&total!==+m[3]))throw new RangeError("پاسخ ناقص دانشگاه. فایل را ذخیره و از دستگاه انتخاب کن.");
    if(!i){total=+m[3];etag=r.headers.get("ETag")}
    if(etag&&etag!==r.headers.get("ETag"))throw new RangeError("فایل در حین دریافت تغییر کرد.");
    const blob=await r.blob();
    if(blob.size!==Number(m[2])-start+1)throw Error("incomplete");
    chunks[i]=blob;done+=blob.size;
    state("دریافت از دانشگاه · "+Math.round(done*100/total)+"٪",5*done/total);return;
   }catch(err){
    if(signal.aborted||err instanceof RangeError)throw err;
    if(attempt===3)throw Error("ارتباط با دانشگاه قطع شد. فایل را ذخیره و از دستگاه انتخاب کن.");
    await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));
   }finally{clearTimeout(timeout);signal.removeEventListener("abort",cancel)}
  }
 }
 await part(0);
 async function pump(){while(next*step<total)await part(next++)}
 await Promise.all([pump(),pump(),pump()]);
 return new Blob(chunks);
}
