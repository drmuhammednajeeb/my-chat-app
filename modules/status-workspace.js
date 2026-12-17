(() => {
'use strict';
const BUCKET='profile-status-media',MAX_TEXT=280,MAX_BYTES=25*1024*1024;
const IMAGES=new Set(['image/jpeg','image/png','image/webp']);
const VIDEOS=new Set(['video/mp4','video/webm','video/quicktime']);
const EXT={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov'};
let grouped=new Map(),channel=null,channelUserId=null,realtimeHandle=null,channelGeneration=0,realtimeRetryTimer=null,realtimeRetryAttempt=0,timer=null,request=0,loadEpoch=0,refreshQueued=false,previewUrl=null,viewerUser=null,viewerIndex=0,viewerRequest=0,composerRequest=0,busy=false,sessionGeneration=0;
const $=id=>document.getElementById(id),actor=()=>state.user?.id||null,isCurrentSession=(uid,generation)=>actor()===uid&&sessionGeneration===generation;
const label=p=>p?.display_name||p?.username||'عضو',profile=r=>r?.profile||r?.profiles||{};
function message(value){const n=$('statusPageMessage');if(n)n.textContent=value||''}
function inform(value){if(typeof toast==='function')toast(value)}
function group(rows){const map=new Map();(rows||[]).forEach(r=>{if(!map.has(r.user_id))map.set(r.user_id,[]);map.get(r.user_id).push(r)});map.forEach(a=>a.sort((x,y)=>new Date(x.created_at)-new Date(y.created_at)));return map}
function avatar(p){const n=document.createElement('span');n.className='status-avatar';if(p?.avatar_url&&/^https:\/\//i.test(p.avatar_url)){const i=document.createElement('img');i.src=p.avatar_url;i.alt='';i.loading='lazy';i.referrerPolicy='no-referrer';n.append(i)}else n.textContent=String(label(p)).trim().slice(0,1)||'U';return n}
function time(v){return v?new Date(v).toLocaleString('ar-SA',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):''}
function card(p,rows,own){const b=document.createElement('button');b.type='button';b.className='status-feed-card';b.append(avatar(p));const c=document.createElement('span');c.className='status-feed-copy';const name=document.createElement('strong');name.textContent=own?'أنت':label(p);const latest=rows.at(-1);const summary=document.createElement('small');summary.textContent=latest.content||(latest.media_type==='video'?'مقطع فيديو':'صورة');const meta=document.createElement('small');meta.className='status-feed-meta';meta.textContent=rows.length+' تحديث · '+time(latest.created_at);c.append(name,summary,meta);const arrow=document.createElement('span');arrow.className='status-feed-arrow';arrow.textContent='‹';b.append(c,arrow);b.addEventListener('click',()=>view(rows[0].user_id));return b}
function render(){const own=$('statusOwnCard'),feed=$('statusFeed');if(!own||!feed||!actor())return;own.replaceChildren();feed.replaceChildren();const mine=grouped.get(actor())||[];if(mine.length)own.append(card(state.profile||profile(mine[0]),mine,true));else{const add=document.createElement('button');add.type='button';add.className='status-own-empty';add.textContent='لم تنشر حالة بعد — أضف أول تحديث';add.onclick=compose;own.append(add)}const ids=[...grouped.keys()].filter(id=>id!==actor());ids.sort((a,b)=>new Date(grouped.get(b).at(-1).created_at)-new Date(grouped.get(a).at(-1).created_at));ids.forEach(id=>feed.append(card(profile(grouped.get(id)[0]),grouped.get(id),false)));if(!ids.length){const p=document.createElement('p');p.className='status-empty';p.textContent='لا توجد حالات منشورة حالياً من بقية الأعضاء.';feed.append(p)}$('statusPage')?.setAttribute('aria-busy','false')}
async function load(){
 const uid=actor();if(!uid||!isOpen())return;
 if(busy){refreshQueued=true;return}
 const epoch=loadEpoch;busy=true;
 try{
  do{
   refreshQueued=false;
   const currentUid=actor();if(!currentUid)return;
   const seq=++request;
   const r=await supabaseClient.from('profile_statuses')
    .select('id,user_id,content,image_path,media_type,created_at,expires_at,profile:profiles!profile_statuses_user_id_fkey(id,username,display_name,avatar_url)')
    .gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false}).limit(250);
   if(epoch!==loadEpoch||seq!==request||currentUid!==actor()||!isOpen())return;
   if(r.error)throw r.error;
   grouped=group(r.data||[]);render();message('');
  }while(refreshQueued&&actor()&&epoch===loadEpoch);
 }catch(e){
  if(epoch===loadEpoch){console.error('Status load failed:',e);message('تعذر تحميل الحالات حالياً. تحقق من الاتصال ثم أعد المحاولة.');$('statusPage')?.setAttribute('aria-busy','false')}
 }finally{
  if(epoch===loadEpoch){
   busy=false;
   if(refreshQueued&&actor()){refreshQueued=false;Promise.resolve().then(()=>void load())}
  }
 }}
function shell(id,title){let m=$(id);if(m)return m;m=document.createElement('div');m.id=id;m.className='status-modal';m.setAttribute('aria-hidden','true');const d=document.createElement('section');d.className='status-dialog';d.setAttribute('role','dialog');d.setAttribute('aria-modal','true');const h=document.createElement('header'),t=document.createElement('h3'),x=document.createElement('button'),body=document.createElement('div');t.textContent=title;x.type='button';x.className='status-close';x.textContent='×';x.setAttribute('aria-label','إغلاق');x.onclick=()=>close(m);h.append(t,x);body.className='status-dialog-body';d.append(h,body);m.append(d);m.onclick=e=>{if(e.target===m)close(m)};document.body.append(m);return m}
function close(m){if(!m)return;m.classList.remove('open');m.setAttribute('aria-hidden','true');if(m.id==='statusComposer'){composerRequest++;clearPreview()}}
function show(m){m.classList.add('open');m.setAttribute('aria-hidden','false')}
function clearPreview(){if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;const p=$('statusComposerPreview');if(p){p.replaceChildren();p.hidden=true}}
async function compose(){
 const composerUid=actor(),composerGeneration=sessionGeneration,composerSeq=++composerRequest;
 if(!composerUid)return inform('سجّل الدخول أولاً');
 const m=shell('statusComposer','إضافة حالة'),body=m.querySelector('.status-dialog-body');body.replaceChildren();
 const hint=document.createElement('p');hint.className='status-hint';hint.textContent='اكتب تحديثاً أو اختر صورة أو فيديو. الحد الأقصى 25 ميجابايت، وتختفي الحالة بعد 24 ساعة.';
 const text=document.createElement('textarea');text.id='statusComposerText';text.maxLength=MAX_TEXT;text.rows=4;text.placeholder='بماذا تفكر؟';
 const audienceSection=document.createElement('section');audienceSection.className='status-audience-section';
 const audienceTitle=document.createElement('strong');audienceTitle.className='status-audience-title';audienceTitle.textContent='من يمكنه مشاهدة حالتك؟';
 const mode=document.createElement('select');mode.id='statusAudienceMode';mode.className='status-audience-mode';
 const allOption=document.createElement('option');allOption.value='all';allOption.textContent='جميع الأعضاء النشطين';
 const selectedOption=document.createElement('option');selectedOption.value='selected';selectedOption.textContent='أشخاص محددون فقط';mode.append(allOption,selectedOption);
 const audienceHint=document.createElement('p');audienceHint.className='status-hint';audienceHint.textContent='لن يتمكن غير المختارين من رؤية الحالة أو وسائطها.';
 const audienceList=document.createElement('div');audienceList.id='statusAudienceList';audienceList.className='status-audience-list';audienceList.hidden=true;
 const audienceState=document.createElement('p');audienceState.className='status-hint';audienceState.textContent='جارٍ تحميل قائمة الأعضاء…';
 audienceList.append(audienceState);
 mode.addEventListener('change',()=>{audienceList.hidden=mode.value!=='selected'});
 audienceSection.append(audienceTitle,mode,audienceHint,audienceList);
 const labelEl=document.createElement('label');labelEl.className='status-file-label';labelEl.textContent='إرفاق صورة أو فيديو';
 const input=document.createElement('input');input.id='statusComposerFile';input.type='file';input.accept='image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime';labelEl.append(input);
 const previewEl=document.createElement('div');previewEl.id='statusComposerPreview';previewEl.className='status-composer-preview';previewEl.hidden=true;
 const msg=document.createElement('p');msg.id='statusComposerMessage';msg.className='status-hint';msg.setAttribute('role','status');
 const actions=document.createElement('div');actions.className='status-actions';
 const cancel=document.createElement('button');cancel.type='button';cancel.className='status-secondary';cancel.textContent='إلغاء';cancel.onclick=()=>close(m);
 const publish=document.createElement('button');publish.type='button';publish.className='status-primary';publish.textContent='نشر الحالة';publish.onclick=()=>publishStatus(text,input,publish,msg,mode,audienceList,composerSeq);
 actions.append(cancel,publish);
 input.onchange=()=>{const f=input.files?.[0];clearPreview();if(!f)return;if((!IMAGES.has(f.type)&&!VIDEOS.has(f.type))||f.size>MAX_BYTES){input.value='';inform('الملف غير مدعوم أو يتجاوز 25 ميجابايت');return}previewUrl=URL.createObjectURL(f);const media=document.createElement(IMAGES.has(f.type)?'img':'video');media.src=previewUrl;media.alt='معاينة الحالة';if(media.tagName==='VIDEO'){media.controls=true;media.muted=true}previewEl.append(media);previewEl.hidden=false};
 body.append(hint,text,audienceSection,labelEl,previewEl,actions,msg);show(m);
 try{
  const result=await supabaseClient.rpc('get_profile_status_audience_candidates');
  if(!isCurrentSession(composerUid,composerGeneration)||composerSeq!==composerRequest||!m.classList.contains('open'))return;
  if(result.error)throw result.error;
  const candidates=Array.isArray(result.data)?result.data:[];
  audienceList.replaceChildren();
  if(!candidates.length){const empty=document.createElement('p');empty.className='status-audience-empty';empty.textContent='لا يوجد أعضاء آخرون مؤهلون للاختيار.';audienceList.append(empty);selectedOption.disabled=true}
  else candidates.forEach(person=>{
   const item=document.createElement('label');item.className='status-audience-person';
   const check=document.createElement('input');check.type='checkbox';check.value=person.user_id;
   const copy=document.createElement('span');copy.className='status-audience-person-copy';
   const name=document.createElement('strong');name.textContent=label(person);
   const username=document.createElement('small');username.textContent=person.username?'@'+person.username:'';
   copy.append(name,username);item.append(check,avatar(person),copy);audienceList.append(item);
  });
 }catch(error){
  if(!isCurrentSession(composerUid,composerGeneration)||composerSeq!==composerRequest||!m.classList.contains('open'))return;
  console.warn('Status audience candidates failed:',error);
  audienceList.replaceChildren();
  const failed=document.createElement('p');failed.className='status-audience-empty';failed.textContent='تعذر تحميل قائمة الأعضاء. يمكنك النشر لجميع الأعضاء، أو إعادة فتح النافذة للمحاولة مجدداً.';audienceList.append(failed);
  selectedOption.disabled=true;
 }
}
async function publishStatus(text,input,button,msg,mode,audienceList,composerSeq){
 const uid=actor(),content=text.value.trim(),file=input.files?.[0]||null,audienceMode=mode.value;
 const selectedIds=audienceMode==='selected'?[...audienceList.querySelectorAll('input[type="checkbox"]:checked')].map(item=>item.value):[];
 if(!uid)return inform('سجّل الدخول أولاً');
 if(!content&&!file)return inform('اكتب نصاً أو أرفق صورة أو فيديو أو اجمع بينها');
 if(content.length>MAX_TEXT)return inform('الحد الأقصى للنص 280 حرفاً');
 if(file&&((!IMAGES.has(file.type)&&!VIDEOS.has(file.type))||file.size>MAX_BYTES))return inform('الوسائط غير مدعومة أو تتجاوز 25 ميجابايت');
 if(audienceMode==='selected'&&!selectedIds.length)return inform('اختر شخصاً واحداً على الأقل لمشاهدة الحالة');
 const id=crypto.randomUUID(),generation=sessionGeneration;let path=null,persisted=false;button.disabled=true;msg.textContent='جارٍ رفع الحالة…';
 try{
  let mediaType=null;
  if(file){
   mediaType=IMAGES.has(file.type)?'image':'video';path=uid+'/'+id+'.'+EXT[file.type];
   const upload=await supabaseClient.storage.from(BUCKET).upload(path,file,{contentType:file.type,cacheControl:'60',upsert:false});
   if(upload.error)throw upload.error;
   if(!isCurrentSession(uid,generation)||composerSeq!==composerRequest||!$('statusComposer')?.classList.contains('open')){
    if(actor()===uid){
     const cleanup=await supabaseClient.storage.from(BUCKET).remove([path]);
     if(cleanup.error)console.warn('Stale status upload cleanup failed:',cleanup.error);
    }else console.warn('Stale status upload cleanup skipped after account change; orphan cleanup may reclaim the object.');
    return;
   }
  }
  const saved=await supabaseClient.rpc('create_profile_status',{
   p_content:content||null,p_image_path:path,p_media_type:mediaType,
   p_audience_mode:audienceMode,p_audience_user_ids:selectedIds
  });
  if(saved.error)throw saved.error;
  persisted=true;
  if(!isCurrentSession(uid,generation)||composerSeq!==composerRequest)return;
  close($('statusComposer'));inform('تم نشر الحالة بنجاح');await load();
 }catch(e){
  if(path&&!persisted){if(actor()===uid){const cleanup=await supabaseClient.storage.from(BUCKET).remove([path]);if(cleanup.error)console.warn('Status upload rollback cleanup failed:',cleanup.error)}else console.warn('Status upload rollback cleanup skipped after account change; orphan cleanup may reclaim the object.')}
  if(!isCurrentSession(uid,generation)||composerSeq!==composerRequest)return;
  console.error('Status publish failed:',e);msg.textContent=e.message||'تعذر نشر الحالة';inform('تعذر نشر الحالة');button.disabled=false;
 }
}
async function view(uid){viewerUser=uid;viewerIndex=0;await renderViewer()}
async function recordStatusView(row,seq){
 const viewerId=actor(),generation=sessionGeneration;
 if(!row||!viewerId||row.user_id===viewerId||seq!==viewerRequest||!isCurrentSession(viewerId,generation))return;
 try{
  const result=await supabaseClient.rpc('record_profile_status_view',{p_status_id:row.id});
  if(!isCurrentSession(viewerId,generation)||seq!==viewerRequest)return;
  if(result.error)throw result.error;
 }catch(error){
  if(isCurrentSession(viewerId,generation)&&seq===viewerRequest)console.warn('Status view recording failed:',error);
 }
}
async function loadStatusViewers(row,button,panel,seq){
 button.disabled=true;panel.hidden=false;panel.replaceChildren();
 const loading=document.createElement('p');loading.className='status-viewers-empty';loading.textContent='جارٍ تحميل المشاهدين…';panel.append(loading);
 try{
  const result=await supabaseClient.rpc('get_profile_status_viewers',{p_status_id:row.id});
  if(seq!==viewerRequest)return;
  if(result.error)throw result.error;
  const viewers=Array.isArray(result.data)?result.data:[];
  button.textContent='المشاهدون ('+viewers.length+')';
  panel.replaceChildren();
  if(!viewers.length){
   const empty=document.createElement('p');empty.className='status-viewers-empty';empty.textContent='لم يشاهد أحد هذه الحالة بعد.';panel.append(empty);
  }else{
   viewers.forEach(viewer=>{
    const item=document.createElement('div');item.className='status-viewer-item';
    item.append(avatar({display_name:viewer.display_name||viewer.username,avatar_url:viewer.avatar_url}));
    const copy=document.createElement('span');copy.className='status-viewer-copy';
    const name=document.createElement('strong');name.textContent=label({display_name:viewer.display_name,username:viewer.username});
    const viewed=document.createElement('small');viewed.textContent=time(viewer.viewed_at);
    copy.append(name,viewed);item.append(copy);panel.append(item);
   });
  }
  button.dataset.loaded='true';
 }catch(error){
  if(seq!==viewerRequest)return;
  panel.replaceChildren();
  const failed=document.createElement('p');failed.className='status-viewers-empty';failed.textContent='تعذر تحميل قائمة المشاهدين. حاول مرة أخرى.';panel.append(failed);
  button.textContent='إعادة تحميل المشاهدين';button.dataset.loaded='false';
  console.warn('Status viewers load failed:',error);
 }finally{if(seq===viewerRequest)button.disabled=false}
}
async function renderViewer(){
 const seq=++viewerRequest,rows=grouped.get(viewerUser)||[];
 if(!rows.length){close($('statusViewer'));await load();return}
 viewerIndex=Math.max(0,Math.min(viewerIndex,rows.length-1));
 const row=rows[viewerIndex],p=profile(row),m=shell('statusViewer','الحالة'),body=m.querySelector('.status-dialog-body');
 if(viewerUser!==actor())void recordStatusView(row,seq);
 body.replaceChildren();
 const heading=document.createElement('p');heading.className='status-viewer-heading';heading.textContent=label(p)+' · '+time(row.created_at);
 const content=document.createElement('div');content.className='status-viewer-content';
 if(row.content){const textNode=document.createElement('p');textNode.className='status-viewer-text';textNode.textContent=row.content;content.append(textNode)}
 if(row.image_path){
  const signed=await supabaseClient.storage.from(BUCKET).createSignedUrl(row.image_path,60);
  if(seq!==viewerRequest)return;
  if(signed.error||!signed.data?.signedUrl){inform('تعذر تحميل الوسائط أو انتهت صلاحية الرابط');await load();return}
  const media=document.createElement(row.media_type==='video'?'video':'img');media.src=signed.data.signedUrl;
  if(media.tagName==='VIDEO'){media.controls=true;media.playsInline=true;media.preload='metadata'}else media.alt='وسائط الحالة';
  content.append(media);
 }
 const actions=document.createElement('div');actions.className='status-actions';
 const prev=document.createElement('button');prev.type='button';prev.className='status-secondary';prev.textContent='السابق';prev.disabled=viewerIndex===0;prev.onclick=()=>{viewerIndex--;renderViewer()};
 const next=document.createElement('button');next.type='button';next.className='status-primary';next.textContent=viewerIndex===rows.length-1?'إغلاق':'التالي';next.onclick=()=>{if(viewerIndex<rows.length-1){viewerIndex++;renderViewer()}else close(m)};
 actions.append(prev,next);
 if(viewerUser===actor()){
  const del=document.createElement('button');del.type='button';del.className='status-danger';del.textContent='حذف الحالة';
  del.onclick=async()=>{const deleteUid=actor(),deleteGeneration=sessionGeneration;if(deleteUid!==row.user_id)return;del.disabled=true;const removed=await supabaseClient.from('profile_statuses').delete().eq('id',row.id).eq('user_id',deleteUid);if(!isCurrentSession(deleteUid,deleteGeneration))return;if(removed.error){del.disabled=false;inform('تعذر حذف الحالة');return}if(row.image_path){const storage=await supabaseClient.storage.from(BUCKET).remove([row.image_path]);if(!isCurrentSession(deleteUid,deleteGeneration))return;if(storage.error)console.warn('Status object cleanup failed:',storage.error)}await load();if(!isCurrentSession(deleteUid,deleteGeneration))return;const left=grouped.get(viewerUser)||[];if(!left.length)close(m);else{viewerIndex=Math.min(viewerIndex,left.length-1);await renderViewer()}};
  actions.append(del);
 }
 body.append(heading,content,actions);
 if(viewerUser===actor()){
  const viewersButton=document.createElement('button');viewersButton.type='button';viewersButton.className='status-secondary status-viewers-toggle';viewersButton.textContent='عرض المشاهدين';viewersButton.setAttribute('aria-expanded','false');
  const viewersPanel=document.createElement('div');viewersPanel.className='status-viewer-list';viewersPanel.hidden=true;
  viewersButton.addEventListener('click',()=>{if(viewersButton.dataset.loaded==='false'){viewersButton.setAttribute('aria-expanded','true');void loadStatusViewers(row,viewersButton,viewersPanel,seq);return}if(!viewersPanel.hidden){viewersPanel.hidden=true;viewersButton.setAttribute('aria-expanded','false');return}viewersButton.setAttribute('aria-expanded','true');if(viewersButton.dataset.loaded==='true'){viewersPanel.hidden=false;return}void loadStatusViewers(row,viewersButton,viewersPanel,seq)});
  body.append(viewersButton,viewersPanel);
 }
 show(m);
}
function isOpen(){return !!$('chat')?.classList.contains('status-mode')&&!$('statusPage')?.classList.contains('hidden')}
function clearRefreshTimer(){if(timer)clearInterval(timer);timer=null}
function stopRealtime(){
  channelGeneration++;
  if(realtimeRetryTimer)clearTimeout(realtimeRetryTimer);
  realtimeRetryTimer=null;realtimeRetryAttempt=0;
  const uid=channelUserId||actor(),active=realtimeHandle;
  channel=null;channelUserId=null;realtimeHandle=null;
  if(active)void realtimeService.release(active);
  else if(uid)void realtimeService.release('status-workspace:'+uid);
 }
 function scheduleRealtimeRetry(uid,generation){
  if(realtimeRetryTimer||generation!==channelGeneration)return;
  const delay=Math.min(30000,1000*Math.pow(2,realtimeRetryAttempt++));
  realtimeRetryTimer=setTimeout(()=>{
   realtimeRetryTimer=null;
   if(generation===channelGeneration&&actor()===uid&&isOpen())subscribe();
  },delay);
 }
 function subscribe(){
  const uid=actor();if(!uid||!isOpen())return Promise.resolve(false);
  if(channel&&channelUserId===uid&&realtimeHandle?.isCurrent())return Promise.resolve(true);
  if(channel)stopRealtime();
  const generation=++channelGeneration;
  let next=null;
  return realtimeService.subscribe({
   key:'status-workspace:'+uid,
   topic:'status-workspace:'+uid,
   userId:uid,
   generation,
   configure:nextChannel=>{
    next=nextChannel;channel=next;channelUserId=uid;
    return next.on('postgres_changes',{event:'*',schema:'public',table:'profile_statuses'},()=>{
     if(generation===channelGeneration&&channel===next&&actor()===uid&&isOpen())void load()
    });
   },
   onStatus:(status,handle)=>{
    if(generation!==channelGeneration||channel!==next||actor()!==uid||!isOpen())return;
    if(status==='SUBSCRIBED'){realtimeRetryAttempt=0;void load();return}
    if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'||status==='CLOSED'){
     console.warn('Status realtime disconnected:',status);
     channel=null;channelUserId=null;realtimeHandle=null;
     void realtimeService.release(handle);
     scheduleRealtimeRetry(uid,generation);
    }
   }
  }).then(handle=>{
   if(!handle)return false;
   if(generation!==channelGeneration||actor()!==uid||!isOpen()||!handle.isCurrent()){
    void realtimeService.release(handle);return false
   }
   realtimeHandle=handle;channel=handle.channel;channelUserId=uid;
   return true
  }).catch(error=>{
   if(generation===channelGeneration){
    channel=null;channelUserId=null;realtimeHandle=null;
    console.warn('Status realtime subscription failed:',error?.message||error);
    scheduleRealtimeRetry(uid,generation)
   }
   return false
  });
 }
 function closeWorkspace(){
 loadEpoch++;request++;viewerRequest++;busy=false;refreshQueued=false;
 stopRealtime();clearRefreshTimer();
 document.querySelectorAll('.status-modal.open').forEach(close);
 const page=$('statusPage');
 page?.classList.add('hidden');page?.setAttribute('aria-hidden','true');
 $('chat')?.classList.remove('status-mode');$('sidebar')?.classList.remove('status-sidebar-mode');
}
function reset(){
 sessionGeneration++;closeWorkspace();grouped=new Map();
 $('statusOwnCard')?.replaceChildren();$('statusFeed')?.replaceChildren();message('');
 $('statusPage')?.setAttribute('aria-busy','false');
}
function ensureTimer(){if(!timer)timer=setInterval(()=>{if(actor()&&isOpen()&&document.visibilityState==='visible')void load()},60000)}
function open(){
 const p=$('statusPage');if(!p||!actor())return;
 p.classList.remove('hidden');p.setAttribute('aria-hidden','false');p.setAttribute('aria-busy','true');
 $('chat')?.classList.add('status-mode');$('sidebar')?.classList.add('status-sidebar-mode');
 subscribe();ensureTimer();void load();
}
function init(){
 $('statusPagePublish')?.addEventListener('click',compose);
 $('statusPageBack')?.addEventListener('click',()=>{setSidebarView('chats');$('sidebar')?.classList.remove('closed');$('chatsTab')?.focus?.()});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){const m=document.querySelector('.status-modal.open');if(m)close(m)}});
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&actor()&&isOpen()){subscribe();void load()}});
 window.addEventListener('focus',()=>{if(actor()&&isOpen()){subscribe();void load()}});
}
const originalEnterApp=window.enterApp;
if(typeof originalEnterApp==='function')window.enterApp=async function(){
 const result=await originalEnterApp.apply(this,arguments);
 if(result&&state.sidebarView==='status'){open()}
 else if(result&&isOpen()){subscribe();ensureTimer();await load()}
 return result
};
window.BizmindStatusWorkspace=Object.freeze({open,close:closeWorkspace,refresh:load,openComposer:compose,reset});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
supabaseClient.auth.onAuthStateChange((_event,session)=>{
 if(session?.user){
  if(actor()!==session.user.id){sessionGeneration++;closeWorkspace();grouped=new Map();return}
  if(isOpen()){subscribe();ensureTimer();void load()}
 }else reset();
});
})();
