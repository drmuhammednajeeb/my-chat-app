'use strict';

/* Conversation workspace: extracted intact from index.html. Loaded as a classic script after the core application script so existing global lexical dependencies remain available. */


function captureWorkspaceContext(conversationId=state.active?.id){
 return {userId:state.user?.id||null,conversationId:conversationId||null,conversationOpenVersion:state.conversationOpenVersion,workspaceLoadVersion:state.workspaceLoadVersion};
}
function isCurrentWorkspaceContext(context,requireActiveConversation=true){
 return !!context?.userId&&state.user?.id===context.userId&&state.conversationOpenVersion===context.conversationOpenVersion&&state.workspaceLoadVersion===context.workspaceLoadVersion&&$('conversationWorkspaceModal')?.classList.contains('open')&&(!requireActiveConversation||state.active?.id===context.conversationId);
}

async function loadWorkspaceData(requestId=null,expectedUserId=state.user?.id){
 const userId=expectedUserId,ids=state.conversations.map(c=>c.id),conversationLoadVersion=requestId===null?state.conversationsLoadVersion:requestId,loadGeneration=state.workspaceDataGeneration=(Number(state.workspaceDataGeneration)||0)+1;
 const isCurrent=()=>!!userId&&state.user?.id===userId&&state.workspaceDataGeneration===loadGeneration&&state.conversationsLoadVersion===conversationLoadVersion;
 if(!isCurrent())return;
 try{
  const [cl,lb,rl]=await Promise.all([
   supabaseClient.from('user_conversation_classifications').select('conversation_id,category,source').eq('user_id',userId),
   supabaseClient.from('user_conversation_labels').select('id,name,color').eq('user_id',userId),
   supabaseClient.from('user_classification_rules').select('id,name,conditions,action,priority').eq('user_id',userId).eq('enabled',true).order('priority')
  ]);
  if(!isCurrent())return;
  if(cl.error)throw cl.error;if(lb.error)throw lb.error;if(rl.error)throw rl.error;
  let labelItems=new Map();
  if(ids.length){
   const {data,error}=await supabaseClient.from('user_conversation_label_items').select('label_id,conversation_id').eq('user_id',userId).in('conversation_id',ids);
   if(!isCurrent())return;
   if(error)throw error;
   (data||[]).forEach(x=>{const set=labelItems.get(x.conversation_id)||new Set();set.add(x.label_id);labelItems.set(x.conversation_id,set)});
  }
  if(!isCurrent())return;
  state.workspaceClassifications=new Map((cl.data||[]).map(x=>[x.conversation_id,x]));
  state.workspaceLabels=lb.data||[];
  state.workspaceRules=rl.data||[];
  state.workspaceLabelItems=labelItems;
  await runWorkspaceClassificationRules(requestId,userId,loadGeneration);
  if(!isCurrent())return;
  renderWorkspaceInboxTabs();
 }catch(e){if(isCurrent())console.warn('Workspace load:',e?.message||e)}
}
async function runWorkspaceClassificationRules(requestId=null,expectedUserId=state.user?.id,workspaceGeneration=state.workspaceDataGeneration){
 const userId=expectedUserId,conversationLoadVersion=requestId===null?state.conversationsLoadVersion:requestId;
 const isCurrent=()=>!!userId&&state.user?.id===userId&&state.workspaceDataGeneration===workspaceGeneration&&state.conversationsLoadVersion===conversationLoadVersion;
 if(!isCurrent())return;
 const conversations=state.conversations.slice();
 for(const c of conversations){
  if(!isCurrent())return;
  const old=state.workspaceClassifications.get(c.id);if(old?.source==='manual')continue;
  const hay=(convName(c)+' '+convPreview(c)).toLowerCase();
  const rule=state.workspaceRules.find(x=>{const key=String(x.conditions?.contains||'').trim().toLowerCase();return key&&hay.includes(key)&&['work','personal'].includes(x.action?.category)});
  if(!rule||(old?.category===rule.action.category&&old?.source==='automatic'))continue;
  const row={user_id:userId,conversation_id:c.id,category:rule.action.category,source:'automatic'};
  const {error}=await supabaseClient.from('user_conversation_classifications').upsert(row,{onConflict:'user_id,conversation_id'});
  if(!isCurrent())return;
  if(!error)state.workspaceClassifications.set(c.id,row);
 }
}
function renderWorkspaceInboxTabs(){const nav=$('workspaceInboxTabs');if(!nav)return;const criteria=window.BizmindListPaneStateController?.getConversationCriteria?.()||{workspaceCategory:'all',workspaceActiveLabelId:null};nav.querySelectorAll('[data-workspace-label]').forEach(b=>b.remove());nav.querySelectorAll('[data-workspace-category]').forEach(b=>b.classList.toggle('active',b.dataset.workspaceCategory===criteria.workspaceCategory&&!criteria.workspaceActiveLabelId));state.workspaceLabels.forEach(label=>{const b=document.createElement('button');b.type='button';b.dataset.workspaceLabel=label.id;b.textContent='# '+label.name;b.classList.toggle('active',criteria.workspaceActiveLabelId===label.id);nav.append(b)})}
async function setConversationCategory(id,category){const context=captureWorkspaceContext(id);if(!isCurrentWorkspaceContext(context))return;if(category===null){const {error}=await supabaseClient.from('user_conversation_classifications').delete().eq('user_id',context.userId).eq('conversation_id',id);if(!isCurrentWorkspaceContext(context))return;if(error)return toast('تعذر إزالة التصنيف');state.workspaceClassifications.delete(id)}else{const row={user_id:context.userId,conversation_id:id,category,source:'manual'};const {error}=await supabaseClient.from('user_conversation_classifications').upsert(row,{onConflict:'user_id,conversation_id'});if(!isCurrentWorkspaceContext(context))return;if(error)return toast('تعذر حفظ التصنيف');state.workspaceClassifications.set(id,row)}renderWorkspaceCategoryButtons();renderConversations()}
function ensureConversationWorkspaceModal(){if($('conversationWorkspaceModal'))return;const m=document.createElement('div');m.id='conversationWorkspaceModal';m.className='workspace-modal';m.innerHTML='<section class="workspace-dialog"><header><div><h2 id="workspaceTitle">مساحة المحادثة</h2><small>مساحة خاصة بحسابك</small></div><button id="workspaceClose">×</button></header><div class="workspace-body"><section><h3>تصنيف المحادثة</h3><div class="workspace-actions"><button data-category="personal">شخصي</button><button data-category="work">عمل</button><button data-category="none">إزالة</button></div></section><section><h3>الوسوم</h3><button id="workspaceCreateLabel">+ إنشاء وسم</button><div id="workspaceLabels"></div><button id="workspaceCreateRule">قاعدة تصنيف تلقائي</button></section><section><h3>ملاحظاتي الخاصة والمتابعة</h3><textarea id="workspaceNoteInput" placeholder="ملاحظات العميل والطلب والمتابعة"></textarea><div class="workspace-grid"><label>حالة الطلب<select id="workspaceOrderStatus"><option value="none">بدون</option><option value="new">جديد</option><option value="in_progress">قيد التنفيذ</option><option value="awaiting_payment">بانتظار الدفع</option><option value="paid">مدفوع</option><option value="shipped">تم الشحن</option><option value="completed">مكتمل</option><option value="cancelled">ملغي</option></select></label><label>المبلغ<input id="workspaceAmount" type="number" min="0" step=".01"></label><label>العملة<input id="workspaceCurrency" value="SAR" maxlength="3"></label><label>المسؤول<select id="workspaceResponsible"><option value="">بدون مسؤول</option></select></label><label>موعد المتابعة<input id="workspaceFollowUp" type="datetime-local"></label></div><button id="workspaceSaveNote">حفظ الملاحظة</button><div id="workspaceNotesList"></div></section><section><h3>الإيصالات والمستندات</h3><p>خاص افتراضياً؛ اختر المشاركة لإتاحته لأعضاء المحادثة.</p><label>مستوى الوصول<select id="workspaceDocumentVisibility"><option value="private">مستودع خاص</option><option value="shared">مستند مشترك</option></select></label><input id="workspaceDocumentFile" type="file" accept="application/pdf,image/jpeg,image/png,image/webp,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain,text/csv"><button id="workspaceUploadDocument">رفع المستند</button><div id="workspaceDocumentsList"></div></section></div></section>';document.body.append(m);$('workspaceClose').onclick=closeConversationWorkspace;m.addEventListener('click',e=>{if(e.target===m)closeConversationWorkspace()});m.querySelectorAll('[data-category]').forEach(b=>b.onclick=()=>setConversationCategory(state.active.id,b.dataset.category==='none'?null:b.dataset.category));$('workspaceCreateLabel').onclick=createWorkspaceLabel;$('workspaceCreateRule').onclick=createWorkspaceRule;$('workspaceSaveNote').onclick=savePrivateConversationNote;$('workspaceUploadDocument').onclick=uploadConversationDocument}
function closeConversationWorkspace(){state.workspaceLoadVersion=(state.workspaceLoadVersion||0)+1;$('conversationWorkspaceModal')?.classList.remove('open')}
function renderWorkspaceCategoryButtons(){const cat=state.workspaceClassifications.get(state.active?.id)?.category||'';$('conversationWorkspaceModal')?.querySelectorAll('[data-category]').forEach(b=>b.classList.toggle('active',b.dataset.category===cat||(b.dataset.category==='none'&&!cat)))}
async function openConversationWorkspace(){const c=state.active;if(!c||!state.user?.id)return;const requestId=state.workspaceLoadVersion=(state.workspaceLoadVersion||0)+1,context=captureWorkspaceContext(c.id);state.workspaceEditingNoteId=null;$('workspaceSaveNote').textContent='حفظ الملاحظة';ensureConversationWorkspaceModal();const modal=$('conversationWorkspaceModal');modal.classList.add('open');$('workspaceTitle').textContent='مساحة: '+convName(c);$('workspaceNoteInput').value='';$('workspaceAmount').value='';$('workspaceFollowUp').value='';$('workspaceOrderStatus').value='none';$('workspaceCurrency').value='SAR';$('workspaceDocumentVisibility').value='private';$('workspaceDocumentFile').value='';$('workspaceNotesList').replaceChildren();$('workspaceDocumentsList').replaceChildren();$('workspaceLabels').replaceChildren();const responsible=$('workspaceResponsible');responsible.replaceChildren(new Option('بدون مسؤول',''));(c.members||[]).forEach(member=>{if(member.user_id===context.userId)return;const p=member.profile||{};responsible.add(new Option(p.display_name||p.username||'عضو',member.user_id))});renderWorkspaceCategoryButtons();await Promise.all([loadPrivateConversationNotes(c.id,requestId),loadConversationDocuments(c.id,requestId)]);if(!isCurrentWorkspaceContext(context))return;renderWorkspaceLabels()}
function renderWorkspaceLabels(){const box=$('workspaceLabels');if(!box||!state.active)return;box.replaceChildren();const assigned=state.workspaceLabelItems.get(state.active.id)||new Set();if(!state.workspaceLabels.length){box.textContent='لا توجد وسوم بعد';return}state.workspaceLabels.forEach(l=>{const b=document.createElement('button');b.textContent=l.name+(assigned.has(l.id)?' ✓':'');b.style.borderColor=l.color;b.onclick=()=>toggleWorkspaceLabel(l.id,!assigned.has(l.id));box.append(b)})}
async function createWorkspaceLabel(){const context=captureWorkspaceContext();if(!isCurrentWorkspaceContext(context,false))return;const name=prompt('اسم الوسم');if(name===null||!isCurrentWorkspaceContext(context,false))return;const color=prompt('لون HEX','#0D9488')||'#0D9488';if(!isCurrentWorkspaceContext(context,false))return;if(!/^#[0-9a-f]{6}$/i.test(color))return toast('لون غير صالح');const {data,error}=await supabaseClient.from('user_conversation_labels').insert({user_id:context.userId,name:name.trim(),color}).select().single();if(!isCurrentWorkspaceContext(context,false))return;if(error)return toast('تعذر إنشاء الوسم');state.workspaceLabels.push(data);renderWorkspaceLabels();renderWorkspaceInboxTabs()}
async function toggleWorkspaceLabel(labelId,add){const context=captureWorkspaceContext();if(!isCurrentWorkspaceContext(context))return;const result=add?await supabaseClient.from('user_conversation_label_items').upsert({user_id:context.userId,label_id:labelId,conversation_id:context.conversationId},{onConflict:'user_id,label_id,conversation_id'}):await supabaseClient.from('user_conversation_label_items').delete().eq('user_id',context.userId).eq('label_id',labelId).eq('conversation_id',context.conversationId);if(!isCurrentWorkspaceContext(context))return;if(result.error)return toast('تعذر تحديث الوسم');const set=state.workspaceLabelItems.get(context.conversationId)||new Set();if(add)set.add(labelId);else set.delete(labelId);state.workspaceLabelItems.set(context.conversationId,set);renderWorkspaceLabels()}
async function createWorkspaceRule(){const context=captureWorkspaceContext(),conversationsLoadVersion=state.conversationsLoadVersion;if(!isCurrentWorkspaceContext(context,false))return;const keyword=prompt('كلمة مفتاحية للتصنيف التلقائي');if(keyword===null||!isCurrentWorkspaceContext(context,false)||keyword.trim().length<2)return;const category=prompt('اكتب work أو personal','work');if(!isCurrentWorkspaceContext(context,false))return;if(!['work','personal'].includes(category))return toast('التصنيف غير صالح');const {data,error}=await supabaseClient.from('user_classification_rules').insert({user_id:context.userId,name:'قاعدة: '+keyword.trim(),conditions:{contains:keyword.trim()},action:{category},enabled:true}).select().single();if(!isCurrentWorkspaceContext(context,false))return;if(error)return toast('تعذر حفظ القاعدة');state.workspaceRules.push(data);await runWorkspaceClassificationRules(conversationsLoadVersion,context.userId);if(!isCurrentWorkspaceContext(context,false))return;renderConversations();toast('تم تفعيل قاعدة التصنيف')}
function isCurrentWorkspaceLoad(id,requestId){return !!id&&state.active?.id===id&&requestId===state.workspaceLoadVersion&&$('conversationWorkspaceModal')?.classList.contains('open')}
async function loadPrivateConversationNotes(id,requestId=state.workspaceLoadVersion){
 const userId=state.user?.id,openToken=state.conversationOpenVersion;
 const isCurrent=()=>!!userId&&state.user?.id===userId&&state.conversationOpenVersion===openToken&&isCurrentWorkspaceLoad(id,requestId);
 if(!isCurrent())return false;
 const {data,error}=await supabaseClient.from('private_conversation_notes').select('id,note,order_status,financial_amount,currency,follow_up_at,responsible_user_id').eq('user_id',state.user.id).eq('conversation_id',id).order('updated_at',{ascending:false}).limit(30);
 if(!isCurrent())return false;
 if(error){toast('تعذر تحميل الملاحظات');return false}
 const box=$('workspaceNotesList');box.replaceChildren();
 (data||[]).forEach(n=>{
  const row=document.createElement('div'),p=document.createElement('p'),edit=document.createElement('button'),b=document.createElement('button');
  p.textContent=(n.note||'متابعة')+' · '+n.order_status+(n.financial_amount!==null?' · '+n.financial_amount+' '+n.currency:'')+(n.follow_up_at?' · متابعة '+new Date(n.follow_up_at).toLocaleString('ar-SA'):'');
  edit.textContent='تعديل';
  edit.onclick=()=>{const context={userId,conversationId:id,conversationOpenVersion:openToken,workspaceLoadVersion:requestId};if(!isCurrentWorkspaceContext(context))return;$('workspaceNoteInput').value=n.note||'';$('workspaceOrderStatus').value=n.order_status;$('workspaceAmount').value=n.financial_amount??'';$('workspaceCurrency').value=n.currency||'SAR';$('workspaceFollowUp').value=n.follow_up_at?new Date(n.follow_up_at).toISOString().slice(0,16):'';$('workspaceResponsible').value=n.responsible_user_id||'';state.workspaceEditingNoteId=n.id;$('workspaceSaveNote').textContent='حفظ التعديل'};
  b.textContent='حذف';
  b.onclick=async()=>{const context={userId,conversationId:id,conversationOpenVersion:openToken,workspaceLoadVersion:requestId};const {error}=await supabaseClient.from('private_conversation_notes').delete().eq('id',n.id).eq('user_id',userId);if(!isCurrentWorkspaceContext(context))return;if(error)return toast('تعذر الحذف');loadPrivateConversationNotes(id,requestId)};
  row.append(p,edit,b);box.append(row)
 });
 return true
}
async function savePrivateConversationNote(){const c=state.active,context=captureWorkspaceContext(),editingNoteId=state.workspaceEditingNoteId,note=$('workspaceNoteInput').value.trim(),amount=$('workspaceAmount').value,currency=$('workspaceCurrency').value.trim().toUpperCase(),follow=$('workspaceFollowUp').value;if(!isCurrentWorkspaceContext(context))return;if(!note&&$('workspaceOrderStatus').value==='none'&&!amount&&!follow)return toast('أدخل بيانات أولاً');if(amount&&(!Number.isFinite(Number(amount))||Number(amount)<0))return toast('مبلغ غير صالح');if(!/^[A-Z]{3}$/.test(currency))return toast('رمز العملة غير صالح');const payload={note,order_status:$('workspaceOrderStatus').value,financial_amount:amount?Number(amount):null,currency,follow_up_at:follow?new Date(follow).toISOString():null,responsible_user_id:$('workspaceResponsible').value||null,updated_at:new Date().toISOString()};const result=editingNoteId?await supabaseClient.from('private_conversation_notes').update(payload).eq('id',editingNoteId).eq('user_id',context.userId).eq('conversation_id',context.conversationId):await supabaseClient.from('private_conversation_notes').insert({user_id:context.userId,conversation_id:context.conversationId,...payload});if(!isCurrentWorkspaceContext(context))return;if(result.error)return toast('تعذر حفظ الملاحظة');state.workspaceEditingNoteId=null;$('workspaceNoteInput').value='';$('workspaceAmount').value='';$('workspaceFollowUp').value='';$('workspaceResponsible').value='';$('workspaceSaveNote').textContent='حفظ الملاحظة';await loadPrivateConversationNotes(context.conversationId,context.workspaceLoadVersion);if(isCurrentWorkspaceContext(context))toast('حُفظت الملاحظة الخاصة')}
async function loadConversationDocuments(id,requestId=state.workspaceLoadVersion){
 const userId=state.user?.id,openToken=state.conversationOpenVersion;
 const isCurrent=()=>!!userId&&state.user?.id===userId&&state.conversationOpenVersion===openToken&&isCurrentWorkspaceLoad(id,requestId);
 if(!isCurrent())return false;
 const {data,error}=await supabaseClient.from('conversation_documents').select('id,owner_id,storage_path,file_name,size_bytes,visibility').eq('conversation_id',id).order('created_at',{ascending:false}).limit(100);
 if(!isCurrent())return false;
 if(error){toast('تعذر تحميل المستندات');return false}
 const box=$('workspaceDocumentsList');box.replaceChildren();
 for(const d of data||[]){
  const row=document.createElement('div'),name=document.createElement('span'),open=document.createElement('button');
  name.textContent=d.file_name+' · '+(d.visibility==='private'?'خاص':'مشترك');open.textContent='فتح';
  open.onclick=async()=>{const context={userId,conversationId:id,conversationOpenVersion:openToken,workspaceLoadVersion:requestId};const {data:s,error}=await supabaseClient.storage.from('conversation-documents').createSignedUrl(d.storage_path,300);if(!isCurrentWorkspaceContext(context))return;if(error)return toast('تعذر فتح المستند');window.open(s.signedUrl,'_blank','noopener')};
  row.append(name,open);
  if(d.owner_id===state.user.id){
   const toggle=document.createElement('button');toggle.textContent=d.visibility==='private'?'مشاركة':'إلغاء المشاركة';
   toggle.onclick=async()=>{const context={userId,conversationId:id,conversationOpenVersion:openToken,workspaceLoadVersion:requestId},v=d.visibility==='private'?'shared':'private';const {error}=await supabaseClient.from('conversation_documents').update({visibility:v,shared_at:v==='shared'?new Date().toISOString():null}).eq('id',d.id).eq('owner_id',userId);if(!isCurrentWorkspaceContext(context))return;if(error)return toast('تعذر تغيير المشاركة');loadConversationDocuments(id,requestId)};
   const del=document.createElement('button');del.textContent='حذف';
   del.onclick=async()=>{const context={userId,conversationId:id,conversationOpenVersion:openToken,workspaceLoadVersion:requestId};if(!isCurrentWorkspaceContext(context)||!confirm('حذف المستند؟'))return;const {error:fileError}=await supabaseClient.storage.from('conversation-documents').remove([d.storage_path]);if(fileError){if(isCurrentWorkspaceContext(context))toast('تعذر حذف الملف من التخزين؛ لم نحذف سجله');return}const {error}=await supabaseClient.from('conversation_documents').delete().eq('id',d.id).eq('owner_id',userId);if(!isCurrentWorkspaceContext(context))return;if(error)return toast('حُذف الملف لكن تعذر حذف سجله؛ أعد المحاولة');loadConversationDocuments(id,requestId)};
   row.append(toggle,del)
  }
  box.append(row)
 }
 return true
}
function sanitizeStorageFileName(value){const safe=String(value||'attachment').normalize('NFKC').replace(/[^A-Za-z0-9._-]+/g,'_').replace(/^\.+/,'').slice(0,120);return safe||'attachment'}
async function uploadConversationDocument(){const context=captureWorkspaceContext(),c={id:context.conversationId},file=$('workspaceDocumentFile').files?.[0];if(!isCurrentWorkspaceContext(context))return;if(!file)return toast('اختر ملفاً');if(!['application/pdf','image/jpeg','image/png','image/webp','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation','text/plain','text/csv'].includes(file.type)||file.size>25*1024*1024)return toast('ملف غير مدعوم أو أكبر من 25 ميجابايت');const path=c.id+'/'+context.userId+'/'+crypto.randomUUID()+'-'+sanitizeStorageFileName(file.name),visibility=$('workspaceDocumentVisibility').value,button=$('workspaceUploadDocument');button.disabled=true;try{const {error:up}=await supabaseClient.storage.from('conversation-documents').upload(path,file,{contentType:file.type});if(up)throw up;if(!isCurrentWorkspaceContext(context)){await supabaseClient.storage.from('conversation-documents').remove([path]);return}const {error}=await supabaseClient.from('conversation_documents').insert({owner_id:context.userId,conversation_id:c.id,storage_path:path,file_name:file.name.slice(0,240),mime_type:file.type,size_bytes:file.size,visibility,shared_at:visibility==='shared'?new Date().toISOString():null});if(error){await supabaseClient.storage.from('conversation-documents').remove([path]);throw error}if(!isCurrentWorkspaceContext(context))return;$('workspaceDocumentFile').value='';await loadConversationDocuments(c.id,context.workspaceLoadVersion);if(isCurrentWorkspaceContext(context))toast(visibility==='shared'?'تمت المشاركة':'تم الحفظ في المستودع الخاص')}catch(e){if(isCurrentWorkspaceContext(context)){console.error(e);toast('تعذر رفع المستند')}}finally{button.disabled=false}}

// Signal only after the complete classic-script module has executed.
window.__BIZMIND_CONVERSATION_WORKSPACE_STATE__=true;
window.__BIZMIND_CONVERSATION_WORKSPACE_READY__?.(true);
