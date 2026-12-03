/* BizmindMakers Backup & Restore — isolated implementation on the current mainline. */
(function(){
'use strict';

const BACKUP_FORMAT='bizmindmakers-chat-backup';
const BACKUP_SCHEMA_VERSION=4;
const BACKUP_MAX_FILE_BYTES=140*1024*1024;
const BACKUP_MAX_BINARY_BYTES=65*1024*1024;
const BACKUP_MAX_PLAINTEXT_BYTES=100*1024*1024;
const BACKUP_KDF_ITERATIONS=310000;
const BACKUP_PAGE_SIZE=500;
const BACKUP_MAX_ROWS=100000;
const PERSONAL_TABLES_V1=[
 'user_settings',
 'user_chat_preferences',
 'user_conversation_settings',
 'user_message_stars',
 'user_conversation_labels',
 'user_conversation_label_items',
 'user_classification_rules',
 'user_conversation_classifications',
 'private_conversation_notes',
 'user_notifications'
];
const PERSONAL_TABLES=[...PERSONAL_TABLES_V1,'chat_lists','chat_list_items'];
const RESTORE_COLUMNS={
 user_chat_preferences:['user_id','conversation_id','theme','cleared_before','is_shortcut','created_at','updated_at','is_archived'],
 user_conversation_settings:['user_id','conversation_id','is_muted','notification_tone','updated_at','is_favorite'],
 user_conversation_labels:['id','user_id','name','color','icon','created_at','updated_at'],
 user_conversation_label_items:['user_id','label_id','conversation_id','created_at'],
 user_classification_rules:['id','user_id','name','enabled','priority','conditions','action','created_at','updated_at'],
 user_conversation_classifications:['user_id','conversation_id','category','source','updated_at'],
 private_conversation_notes:['id','user_id','conversation_id','note','order_status','financial_amount','currency','follow_up_at','responsible_user_id','created_at','updated_at'],
 user_message_stars:['user_id','conversation_id','message_id','created_at'],
 chat_lists:['id','user_id','name','sort_order','created_at','updated_at','folder_type','color'],
 chat_list_items:['user_id','list_id','conversation_id','created_at']
};
const RESTORE_TABLES=[
 'user_settings',
 'user_chat_preferences',
 'user_conversation_settings',
 'user_conversation_labels',
 'user_conversation_label_items',
 'user_classification_rules',
 'user_conversation_classifications',
 'private_conversation_notes',
 'user_message_stars',
 'chat_lists',
 'chat_list_items'
];
let selectedBackup=null;
let busy=false;

function backupEscape(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function backupCurrentUser(){return typeof state!=='undefined'&&state.user?.id?state.user:null}
function backupAssertRestorableTable(name){if(!RESTORE_TABLES.includes(name))throw new Error('جدول غير مسموح بالاستعادة: '+name)}
function backupPickRestoreRow(name,row,userId){
 backupAssertRestorableTable(name);
 const columns=RESTORE_COLUMNS[name];
 if(!columns)throw new Error('لا توجد خريطة حقول معتمدة للاستعادة: '+name);
 const safe={};
 for(const key of columns)if(Object.prototype.hasOwnProperty.call(row,key))safe[key]=row[key];
 safe.user_id=userId;
 return safe;
}
function backupToast(message){if(typeof toast==='function')toast(message);else console.info(message)}
function backupHex(buffer){return Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,'0')).join('')}
function backupBase64(bytes){
 let binary='';
 for(let offset=0;offset<bytes.length;offset+=0x8000)binary+=String.fromCharCode(...bytes.subarray(offset,offset+0x8000));
 return btoa(binary);
}
function backupFromBase64(value){
 const binary=atob(value),bytes=new Uint8Array(binary.length);
 for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
 return bytes;
}
async function backupDeriveKey(passphrase,salt){
 const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(passphrase),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:BACKUP_KDF_ITERATIONS,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function backupEncryptEnvelope(backup,passphrase){
 if(!globalThis.crypto?.subtle)throw new Error('التشفير الآمن غير مدعوم في هذا المتصفح.');
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
 const key=await backupDeriveKey(passphrase,salt);
 const plaintext=new TextEncoder().encode(JSON.stringify(backup));
 const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,plaintext);
 return {format:BACKUP_FORMAT,schemaVersion:BACKUP_SCHEMA_VERSION,createdAt:backup.createdAt,userId:backup.userId,encryption:{algorithm:'AES-256-GCM',kdf:'PBKDF2-SHA-256',iterations:BACKUP_KDF_ITERATIONS,salt:backupBase64(salt),iv:backupBase64(iv)},ciphertext:backupBase64(new Uint8Array(ciphertext))};
}
async function backupDigest(value){
 if(!globalThis.crypto?.subtle)throw new Error('المتصفح لا يدعم التحقق المشفر من سلامة النسخة.');
 const bytes=new TextEncoder().encode(JSON.stringify(value));
 return backupHex(await crypto.subtle.digest('SHA-256',bytes));
}
function backupCanonicalPayload(backup){
 const canonical={format:backup.format,schemaVersion:backup.schemaVersion,createdAt:backup.createdAt,userId:backup.userId,personal:backup.personal,conversationArchive:backup.conversationArchive};
 if(Number(backup.schemaVersion)>=2)canonical.profile=backup.profile??null;
 return canonical;
}
async function backupFetchAll(makeQuery,label,orderBy){
 const rows=[];
 for(let offset=0;;offset+=BACKUP_PAGE_SIZE){
  let query=makeQuery();
  for(const column of (Array.isArray(orderBy)?orderBy:orderBy?[orderBy]:[]))query=query.order(column,{ascending:true});
  const {data,error}=await query.range(offset,offset+BACKUP_PAGE_SIZE-1);
  if(error)throw new Error('تعذر قراءة '+label+': '+error.message);
  const page=data||[];
  rows.push(...page);
  if(rows.length>BACKUP_MAX_ROWS)throw new Error('حجم البيانات في '+label+' تجاوز الحد الآمن للتصدير.');
  if(page.length<BACKUP_PAGE_SIZE)break;
 }
 return rows;
}
function backupMimeTypeFromPath(path,fallback){const ext=String(path).split('.').pop().toLowerCase();const map={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',pdf:'application/pdf',webm:'audio/webm',ogg:'audio/ogg',m4a:'audio/mp4',mp4:'audio/mp4',mp3:'audio/mpeg',wav:'audio/wav',aac:'audio/aac'};return map[ext]||fallback||'application/octet-stream'}
function backupIsSafeStoragePath(path){
 if(typeof path!=='string'||!path||path.startsWith('/'))return false;
 return path.split('/').every(part=>{
  if(!part||part.includes('\\'))return false;
  try{const decoded=decodeURIComponent(part);return decoded!=='.'&&decoded!=='..'&&!decoded.includes('/')&&!decoded.includes('\\')}catch(_){return false}
 });
}
function backupStoragePathFromPublicUrl(value,bucket){
 try{const url=new URL(value),marker='/storage/v1/object/public/'+bucket+'/',index=url.pathname.indexOf(marker);if(index<0)return null;const path=decodeURIComponent(url.pathname.slice(index+marker.length));if(!path||path.startsWith('/')||path.split('/').some(part=>part==='.'||part==='..'))return null;return path}catch(_){return null}
}
async function backupCreate(){
 const user=backupCurrentUser();
 if(!user)throw new Error('يجب تسجيل الدخول أولاً.');
 const personal={};
 const queryFor={
  user_settings:()=>supabaseClient.from('user_settings').select('user_id,settings,updated_at').eq('user_id',user.id),
  user_chat_preferences:()=>supabaseClient.from('user_chat_preferences').select(RESTORE_COLUMNS.user_chat_preferences.join(',')).eq('user_id',user.id),
  user_conversation_settings:()=>supabaseClient.from('user_conversation_settings').select(RESTORE_COLUMNS.user_conversation_settings.join(',')).eq('user_id',user.id),
  user_message_stars:()=>supabaseClient.from('user_message_stars').select(RESTORE_COLUMNS.user_message_stars.join(',')).eq('user_id',user.id),
  user_conversation_labels:()=>supabaseClient.from('user_conversation_labels').select(RESTORE_COLUMNS.user_conversation_labels.join(',')).eq('user_id',user.id),
  user_conversation_label_items:()=>supabaseClient.from('user_conversation_label_items').select(RESTORE_COLUMNS.user_conversation_label_items.join(',')).eq('user_id',user.id),
  user_classification_rules:()=>supabaseClient.from('user_classification_rules').select(RESTORE_COLUMNS.user_classification_rules.join(',')).eq('user_id',user.id),
  user_conversation_classifications:()=>supabaseClient.from('user_conversation_classifications').select(RESTORE_COLUMNS.user_conversation_classifications.join(',')).eq('user_id',user.id),
  private_conversation_notes:()=>supabaseClient.from('private_conversation_notes').select(RESTORE_COLUMNS.private_conversation_notes.join(',')).eq('user_id',user.id),
  user_notifications:()=>supabaseClient.from('user_notifications').select('id,recipient_id,actor_id,conversation_id,message_id,notification_type,title,body,created_at,read_at').eq('recipient_id',user.id),
  chat_lists:()=>supabaseClient.from('chat_lists').select(RESTORE_COLUMNS.chat_lists.join(',')).eq('user_id',user.id),
  chat_list_items:()=>supabaseClient.from('chat_list_items').select(RESTORE_COLUMNS.chat_list_items.join(',')).eq('user_id',user.id)
 };
 const orderFor={user_settings:['updated_at','user_id'],user_chat_preferences:['created_at','conversation_id'],user_conversation_settings:['updated_at','conversation_id'],user_message_stars:['created_at','message_id'],user_conversation_labels:['created_at','id'],user_conversation_label_items:['created_at','label_id','conversation_id'],user_classification_rules:['created_at','id'],user_conversation_classifications:['updated_at','conversation_id'],private_conversation_notes:['created_at','id'],user_notifications:['created_at','id'],chat_lists:['created_at','id'],chat_list_items:['created_at','list_id','conversation_id']};
 for(const table of PERSONAL_TABLES)personal[table]=await backupFetchAll(queryFor[table],table,orderFor[table]);
 const {data:profileRow,error:profileError}=await supabaseClient.from('profiles').select('id,username,display_name,bio,avatar_url,updated_at').eq('id',user.id).maybeSingle();
 if(profileError)throw new Error('تعذر تصدير الملف الشخصي: '+profileError.message);
 const profile=profileRow?{id:profileRow.id,username:profileRow.username,display_name:profileRow.display_name,bio:profileRow.bio,avatar_url:profileRow.avatar_url,updated_at:profileRow.updated_at}:null;
 personal.user_settings=personal.user_settings.map(row=>({
  user_id:row.user_id,
  settings:row.settings&&['dark','light','system'].includes(row.settings.theme)?{theme:row.settings.theme}:{},
  updated_at:row.updated_at
 }));
 const membership=await backupFetchAll(()=>supabaseClient.from('conversation_members').select('conversation_id').eq('user_id',user.id),'عضويات المحادثات','conversation_id');
 const conversationIds=[...new Set(membership.map(row=>row.conversation_id).filter(Boolean))];
 const conversationArchive={conversationCount:conversationIds.length,conversations:[],memberships:[],messages:[],pins:[],documents:[],groupSettings:[],membershipEvents:[],privateReplyContexts:[],messageEditHistory:[],attachments:[]};
 for(let i=0;i<conversationIds.length;i+=100){
  const ids=conversationIds.slice(i,i+100);
  conversationArchive.conversations.push(...await backupFetchAll(()=>supabaseClient.from('conversations').select('id,type,title,created_by,created_at,updated_at,last_message_at,description,is_public,avatar_path').in('id',ids),'المحادثات',['created_at','id']));
  for(const table of ['chat_messages','message_pins']){
   const key=table==='chat_messages'?'messages':'pins';
   conversationArchive[key].push(...await backupFetchAll(()=>{
    const columns=table==='chat_messages'?'id,conversation_id,sender_id,content,attachment_path,attachment_type,reply_to,edited_at,deleted_at,created_at,edit_revision,expires_at':'id,conversation_id,message_id,pinned_by,pinned_at';
    const query=supabaseClient.from(table).select(columns).in('conversation_id',ids);
    return table==='chat_messages'?query.is('deleted_at',null):query;
   },'أرشيف '+table,table==='message_pins'?['pinned_at','id']:['created_at','id']));
  }
  conversationArchive.memberships.push(...await backupFetchAll(()=>supabaseClient.from('conversation_members').select('conversation_id,user_id,role,joined_at,last_read_at,last_delivered_at').in('conversation_id',ids),'عضويات المحادثات',['conversation_id','user_id']));
  conversationArchive.groupSettings.push(...await backupFetchAll(()=>supabaseClient.from('conversation_group_settings').select('conversation_id,only_admins_can_send,disappearing_seconds,theme_color,updated_by,updated_at,background_theme').in('conversation_id',ids),'إعدادات المجموعات',['updated_at','conversation_id']));
  conversationArchive.membershipEvents.push(...await backupFetchAll(()=>supabaseClient.from('conversation_member_events').select('id,conversation_id,actor_id,target_user_id,event_type,details,created_at').in('conversation_id',ids),'سجل العضويات',['created_at','id']));
  conversationArchive.privateReplyContexts.push(...await backupFetchAll(()=>supabaseClient.from('private_reply_contexts').select('direct_message_id,direct_conversation_id,sender_id,source_conversation_id,source_message_id,quoted_content,quoted_sender_id,created_at').in('direct_conversation_id',ids),'سياقات الرد الخاص',['created_at','direct_message_id']));
  conversationArchive.documents.push(...await backupFetchAll(()=>supabaseClient.from('conversation_documents').select('id,owner_id,conversation_id,storage_path,file_name,mime_type,size_bytes,visibility,created_at,shared_at').in('conversation_id',ids),'مستندات المحادثات',['created_at','id']));
 }
 for(let i=0;i<conversationArchive.messages.length;i+=100){const ids=conversationArchive.messages.slice(i,i+100).map(row=>row.id);if(ids.length)conversationArchive.messageEditHistory.push(...await backupFetchAll(()=>supabaseClient.from('message_edit_history').select('id,message_id,editor_id,old_content,new_content,revision_number,edited_at').in('message_id',ids),'سجل تعديلات الرسائل',['edited_at','id']))}
 const fileRefs=new Map();
 for(const message of conversationArchive.messages){
  if(!message.attachment_path)continue;
  const key='chat-media:'+message.attachment_path;
  const current=fileRefs.get(key)||{bucket:'chat-media',path:message.attachment_path,mimeType:message.attachment_type||'application/octet-stream',kind:'message',conversationId:message.conversation_id,senderId:message.sender_id,ownerId:message.attachment_path.split('/')[1]||null,messageIds:[]};
  current.messageIds.push(message.id);fileRefs.set(key,current);
 }
 for(const doc of conversationArchive.documents){
  fileRefs.set('conversation-documents:'+doc.storage_path,{bucket:'conversation-documents',path:doc.storage_path,mimeType:doc.mime_type||'application/octet-stream',kind:'document',conversationId:doc.conversation_id,ownerId:doc.owner_id,documentId:doc.id,fileName:doc.file_name,visibility:doc.visibility});
 }
 // Channel avatars are shared conversation assets, not personal-owned files. Keep their path metadata in the archive; do not duplicate shared binaries into an account backup.
 const avatarPath=backupStoragePathFromPublicUrl(profile?.avatar_url,'avatars');
 if(avatarPath&&avatarPath.split('/')[0]===user.id)fileRefs.set('avatars:'+avatarPath,{bucket:'avatars',path:avatarPath,mimeType:'image/*',kind:'profile-avatar',ownerId:user.id});
 let binaryBytes=0;
 for(const ref of fileRefs.values()){
  const {data,error}=await supabaseClient.storage.from(ref.bucket).download(ref.path);
  if(error||!data)throw new Error('تعذر تضمين ملف مرفق في النسخة ('+ref.path+'): '+(error?.message||'الملف غير متاح').slice(0,220));
  const bytes=new Uint8Array(await data.arrayBuffer());binaryBytes+=bytes.byteLength;
  if(binaryBytes>BACKUP_MAX_BINARY_BYTES)throw new Error('تجاوز حجم المرفقات 65 ميجابايت. أوقفنا التصدير بدلاً من إصدار نسخة ناقصة.');
  const sha256=backupHex(await crypto.subtle.digest('SHA-256',bytes));
  conversationArchive.attachments.push({...ref,mimeType:data.type&&data.type!=='application/octet-stream'?data.type:backupMimeTypeFromPath(ref.path,ref.mimeType),sizeBytes:bytes.byteLength,sha256,data:backupBase64(bytes)});
 }
 const payload={
  format:BACKUP_FORMAT,
  schemaVersion:BACKUP_SCHEMA_VERSION,
  createdAt:new Date().toISOString(),
  userId:user.id,
  profile,
  personal,
  conversationArchive
 };
 const serializedSize=new TextEncoder().encode(JSON.stringify(payload)).length;
 if(serializedSize>BACKUP_MAX_PLAINTEXT_BYTES)throw new Error('حجم النسخة يتجاوز 100 ميجابايت قبل التشفير. قسّم النسخ الاحتياطي إلى نطاقات أصغر في إصدار لاحق.');
 const checksum=await backupDigest(backupCanonicalPayload(payload));
 return {...payload,checksum};
}
async function backupDownload(backup,passphrase){
 const envelope=await backupEncryptEnvelope(backup,passphrase);
 const blob=new Blob([JSON.stringify(envelope)],{type:'application/json;charset=utf-8'});
 if(blob.size>BACKUP_MAX_FILE_BYTES)throw new Error('حجم ملف النسخة المشفر تجاوز الحد المسموح.');
 const url=URL.createObjectURL(blob);
 const a=document.createElement('a');
 const stamp=new Date(backup.createdAt).toISOString().replace(/[:.]/g,'-');
 a.href=url;a.download='bizmindmakers-backup-encrypted-'+stamp+'.json';
 document.body.append(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function backupValidateShape(value,user,expectedSchemaVersion=value?.schemaVersion){
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('ملف النسخة غير صالح.');
 if(value.format!==BACKUP_FORMAT)throw new Error('صيغة الملف ليست نسخة احتياطية معتمدة من BizmindMakers Chat.');
 if(![1,2,3,4].includes(value.schemaVersion))throw new Error('إصدار النسخة غير مدعوم. لا يمكن المتابعة بأمان.');
 if(value.userId!==user.id)throw new Error('هذه النسخة مرتبطة بحساب آخر. لن يتم استيراد بياناتها إلى حسابك.');
 if(!value.personal||typeof value.personal!=='object'||!value.conversationArchive||typeof value.conversationArchive!=='object'||value.schemaVersion!==expectedSchemaVersion)throw new Error('بنية النسخة ناقصة أو تالفة.');
 const requiredTables=value.schemaVersion===1?PERSONAL_TABLES_V1:PERSONAL_TABLES;
 for(const table of requiredTables){
  const rows=value.personal[table];
  if(!Array.isArray(rows))throw new Error('قسم البيانات غير مكتمل: '+table);
  if(rows.length>BACKUP_MAX_ROWS)throw new Error('عدد السجلات يتجاوز الحد المسموح.');
  for(const row of rows){
   if(!row||typeof row!=='object'||Array.isArray(row))throw new Error('سجل غير صالح في '+table);
   if(table==='user_notifications'){
    if(row.recipient_id!==user.id)throw new Error('تحتوي النسخة على إشعار لا يخص الحساب الحالي.');
   }else if(row.user_id!==user.id)throw new Error('تحتوي النسخة على سجل لا يخص الحساب الحالي: '+table);
  }
 }
 const requiredArchiveKeys=['conversations','messages','pins'];
  for(const key of requiredArchiveKeys){
  if(!Array.isArray(value.conversationArchive[key]))throw new Error('أرشيف المحادثات غير مكتمل.');
  if(value.conversationArchive[key].length>BACKUP_MAX_ROWS)throw new Error('أرشيف المحادثات يتجاوز الحد الآمن.');
 }
 if(value.schemaVersion>=2){
  if(value.profile!==null&&(!value.profile||typeof value.profile!=='object'||Array.isArray(value.profile)||value.profile.id!==user.id))throw new Error('بيانات الملف الشخصي غير مرتبطة بالحساب الحالي.');
  for(const key of ['documents','attachments','memberships','groupSettings','membershipEvents','privateReplyContexts','messageEditHistory']){if(!Array.isArray(value.conversationArchive[key]))throw new Error('قسم الأرشيف غير مكتمل: '+key);if(value.conversationArchive[key].length>BACKUP_MAX_ROWS)throw new Error('عدد السجلات يتجاوز الحد الآمن: '+key)}
  let total=0;
  for(const item of value.conversationArchive.attachments){
   if(!item||!['chat-media','conversation-documents','avatars','channel-avatars'].includes(item.bucket)||typeof item.path!=='string'||typeof item.data!=='string'||!Number.isSafeInteger(item.sizeBytes)||item.sizeBytes<0||item.data.length!==Math.ceil(item.sizeBytes/3)*4||item.data.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(item.data))throw new Error('سجل مرفق غير صالح.');
   const parts=item.path.split('/');
   if(!backupIsSafeStoragePath(item.path))throw new Error('مسار مرفق غير آمن.');
   if(['chat-media','conversation-documents'].includes(item.bucket)&&(typeof item.conversationId!=='string'||parts[0]!==item.conversationId||parts[1]!==user.id))throw new Error('مسار المرفق لا يطابق المحادثة والحساب الحاليين.');
   if(item.bucket==='avatars'&&parts[0]!==user.id)throw new Error('مسار الصورة الشخصية لا يخص الحساب الحالي.');
   if(item.bucket==='chat-media'&&(!Array.isArray(item.messageIds)||!item.messageIds.length||typeof item.senderId!=='string'))throw new Error('مرجع مرفق الرسالة غير مكتمل.');
   if(item.bucket==='conversation-documents'&&(item.ownerId!==user.id||typeof item.documentId!=='string'))throw new Error('مرجع المستند لا يخص الحساب الحالي.');
   if(value.schemaVersion>=4&&(!/^[a-f0-9]{64}$/.test(item.sha256||'')))throw new Error('بصمة SHA-256 للمرفق غير صالحة أو مفقودة.');
   total+=item.sizeBytes;if(total>BACKUP_MAX_BINARY_BYTES)throw new Error('حجم المرفقات يتجاوز الحد الآمن.');
  }
 }
}
async function backupParseFile(file,passphrase){
 if(!file)throw new Error('اختر ملف النسخة الاحتياطية.');
 if(file.size>BACKUP_MAX_FILE_BYTES)throw new Error('حجم الملف المشفر أكبر من الحد المسموح.');
 if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>256)throw new Error('أدخل كلمة مرور بين 12 و256 حرفاً.');
 if(!globalThis.crypto?.subtle)throw new Error('فك التشفير الآمن غير مدعوم في هذا المتصفح أو يتطلب اتصال HTTPS.');
 const raw=await file.text();
 let envelope;
 try{envelope=JSON.parse(raw)}catch(_){throw new Error('تعذر قراءة الملف؛ تأكد أنه ملف JSON سليم.')}
 const user=backupCurrentUser();
 if(!user)throw new Error('يجب تسجيل الدخول أولاً.');
 if(envelope?.format!==BACKUP_FORMAT||![1,2,3,4].includes(envelope?.schemaVersion))throw new Error('صيغة النسخة أو إصدارها غير مدعوم.');
 if(envelope.userId!==user.id)throw new Error('هذه النسخة مرتبطة بحساب آخر. لن يتم استيراد بياناتها إلى حسابك.');
 const meta=envelope.encryption;
 if(meta?.algorithm!=='AES-256-GCM'||meta?.kdf!=='PBKDF2-SHA-256'||meta?.iterations!==BACKUP_KDF_ITERATIONS||typeof envelope.ciphertext!=='string')throw new Error('بيانات التشفير في الملف غير صالحة.');
 let value;
 try{
  const salt=backupFromBase64(meta.salt),iv=backupFromBase64(meta.iv),ciphertext=backupFromBase64(envelope.ciphertext);
  if(salt.length!==16||iv.length!==12||ciphertext.length>BACKUP_MAX_FILE_BYTES)throw new Error('Invalid encrypted payload dimensions.');
  const key=await backupDeriveKey(passphrase,salt);
  const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv},key,ciphertext);
  if(plaintext.byteLength>BACKUP_MAX_PLAINTEXT_BYTES)throw new Error('Decrypted backup exceeds the safe size limit.');
  value=JSON.parse(new TextDecoder().decode(plaintext));
 }catch(_){throw new Error('تعذر فك تشفير النسخة. تحقق من كلمة المرور ومن سلامة الملف.')}
 backupValidateShape(value,user,envelope.schemaVersion);
 const expected=await backupDigest(backupCanonicalPayload(value));
 if(typeof value.checksum!=='string'||value.checksum!==expected)throw new Error('فشل التحقق من بصمة SHA-256 داخل النسخة.');
 return value;
}
function backupCountSummary(backup){
 const personal=Object.entries(backup.personal).map(([name,rows])=>({name,count:rows.length}));
 const archive=backup.conversationArchive;
 return {personal,archive:{conversations:archive.conversations.length,messages:archive.messages.length,pins:archive.pins.length,documents:(archive.documents||[]).length,attachments:(archive.attachments||[]).length,attachmentBytes:(archive.attachments||[]).reduce((sum,item)=>sum+(item.sizeBytes||0),0)}};
}
async function backupExistingConversationIds(userId){
 const rows=await backupFetchAll(()=>supabaseClient.from('conversation_members').select('conversation_id').eq('user_id',userId),'التحقق من المحادثات المتاحة','conversation_id');
 return new Set(rows.map(row=>row.conversation_id));
}
async function backupExistingMembershipPairs(conversationIds){
 const pairs=new Set();
 for(let i=0;i<conversationIds.length;i+=100){
  const ids=conversationIds.slice(i,i+100);
  const rows=await backupFetchAll(()=>supabaseClient.from('conversation_members').select('conversation_id,user_id').in('conversation_id',ids),'التحقق من مسؤولي الملاحظات',['conversation_id','user_id']);
  rows.forEach(row=>pairs.add(row.conversation_id+':'+row.user_id));
 }
 return pairs;
}
async function backupStorageObjectExists(bucket,path){
 const parts=String(path).split('/'),name=parts.pop(),folder=parts.join('/');
 const {data,error}=await supabaseClient.storage.from(bucket).list(folder,{search:name,limit:100});
 if(error)throw new Error('تعذر فحص الملف في التخزين: '+error.message);
 return (data||[]).some(item=>item.name===name);
}
async function backupPreflightAttachmentIntegrity(backup,user,available){
 const verified=[];
 for(const item of (backup.conversationArchive.attachments||[])){
  if(item.bucket!=='avatars'&&!available.has(item.conversationId))continue;
  if(item.bucket==='avatars'&&String(item.path).split('/')[0]!==user.id)continue;
  const bytes=backupFromBase64(item.data);
  if(bytes.byteLength!==item.sizeBytes)throw new Error('حجم المرفق لا يطابق بيانات النسخة: '+item.path);
  const digest=backupHex(await crypto.subtle.digest('SHA-256',bytes));
  if(backup.schemaVersion>=4&&digest!==item.sha256)throw new Error('فشلت بصمة SHA-256 للمرفق قبل الاستعادة: '+item.path);
  if(await backupStorageObjectExists(item.bucket,item.path)){
   const {data,error}=await supabaseClient.storage.from(item.bucket).download(item.path);
   if(error||!data)throw new Error('تعذر التحقق من الملف الموجود في التخزين: '+item.path);
   const existing=new Uint8Array(await data.arrayBuffer());
   if(existing.byteLength!==bytes.byteLength)throw new Error('يوجد ملف مخزّن بحجم مختلف عن النسخة: '+item.path);
   const existingDigest=backupHex(await crypto.subtle.digest('SHA-256',existing));
   if(existingDigest!==digest)throw new Error('يوجد ملف مخزّن بمحتوى مختلف؛ أوقفنا الاستعادة دون استبداله: '+item.path);
  }
  verified.push({bucket:item.bucket,path:item.path,sizeBytes:bytes.byteLength,sha256:digest});
 }
 return verified;
}
async function backupVerifyStorageBytes(bucket,path,expectedDigest,expectedSize){
 const {data,error}=await supabaseClient.storage.from(bucket).download(path);
 if(error||!data)throw new Error('تعذر التحقق من الملف بعد رفعه مرحلياً: '+path);
 const bytes=new Uint8Array(await data.arrayBuffer());
 if(bytes.byteLength!==expectedSize)throw new Error('تغير حجم الملف أثناء الرفع المرحلي: '+path);
 const digest=backupHex(await crypto.subtle.digest('SHA-256',bytes));
 if(digest!==expectedDigest)throw new Error('فشل التحقق من SHA-256 بعد الرفع المرحلي: '+path);
}
async function backupBuildRestoreJournalPlan(backup,user,available,restoreId){
 const objects=[],byKey=new Map(),archive=backup.conversationArchive||{};
 for(const item of (archive.attachments||[])){
  if(!['avatars','conversation-documents'].includes(item.bucket))continue;
  const parts=String(item.path||'').split('/');
  let eligible=false,conversationId=null;
  if(item.bucket==='avatars')eligible=parts[0]===user.id&&parts.length>=2;
  else if(item.bucket==='conversation-documents'&&available.has(item.conversationId)&&item.ownerId===user.id&&parts[0]===item.conversationId&&parts[1]===user.id){
   const meta=(archive.documents||[]).find(row=>row.id===item.documentId);
   eligible=!!meta&&meta.owner_id===user.id&&meta.conversation_id===item.conversationId&&meta.storage_path===item.path;
   conversationId=item.conversationId;
  }
  if(!eligible)continue;
  const bytes=backupFromBase64(item.data);
  const digest=backupHex(await crypto.subtle.digest('SHA-256',bytes));
  if(bytes.byteLength!==item.sizeBytes||(backup.schemaVersion>=4&&digest!==item.sha256))throw new Error('فشل التحقق من سلامة المرفق قبل تسجيله للاستعادة: '+item.path);
  const key=item.bucket+':'+item.path;
  if(byKey.has(key))throw new Error('تحتوي النسخة على مسار مرفق مكرر: '+item.path);
  if(objects.length>=1000)throw new Error('تتجاوز النسخة الحد الآمن البالغ 1000 مرفق قابل للاستعادة في العملية الواحدة.');
  const descriptor={
   object_id:crypto.randomUUID(),
   bucket_id:item.bucket,
   object_path:item.path,
   expected_sha256:digest,
   expected_size_bytes:bytes.byteLength,
   conversation_id:conversationId
  };
  objects.push(descriptor);
  byKey.set(key,descriptor);
 }
 return {restoreId,objects,byKey};
}
async function backupStageRestoreAttachments(backup,user,available,journalPlan){
 const staged=[],documents=[];
 let restored=0,skipped=0,avatarUrl=null,journalPrepared=false;
 const archive=backup.conversationArchive||{};
 try{
  if(journalPlan.objects.length){
   const {error}=await supabaseClient.rpc('backup_restore_prepare',{
    p_restore_id:journalPlan.restoreId,
    p_objects:journalPlan.objects
   });
   if(error)throw new Error('تعذر تسجيل عملية استعادة المرفقات قبل الرفع: '+error.message);
   journalPrepared=true;
  }
  for(const item of (archive.attachments||[])){
   const pathParts=String(item.path||'').split('/');
   const bytes=backupFromBase64(item.data);
   const digest=backupHex(await crypto.subtle.digest('SHA-256',bytes));
   if(bytes.byteLength!==item.sizeBytes||(backup.schemaVersion>=4&&digest!==item.sha256))throw new Error('فشل التحقق من سلامة المرفق قبل الرفع: '+item.path);
   let eligible=false;
   if(item.bucket==='avatars')eligible=pathParts[0]===user.id;
   else if(item.bucket==='chat-media'&&available.has(item.conversationId)&&pathParts[1]===user.id&&item.senderId===user.id&&(item.messageIds||[]).length){
    const {data:messages,error:messageError}=await supabaseClient.from('chat_messages').select('id,sender_id,attachment_path').in('id',item.messageIds).eq('conversation_id',item.conversationId);
    if(messageError)throw new Error('تعذر التحقق من ملكية مرفق الرسالة: '+messageError.message);
    eligible=(messages||[]).some(row=>row.sender_id===user.id&&row.attachment_path===item.path);
   }else if(item.bucket==='conversation-documents'&&available.has(item.conversationId)&&item.ownerId===user.id&&pathParts[0]===item.conversationId&&pathParts[1]===user.id){
    const meta=(archive.documents||[]).find(row=>row.id===item.documentId);
    if(!meta||meta.owner_id!==user.id||meta.conversation_id!==item.conversationId||meta.storage_path!==item.path)throw new Error('بيانات المستند لا تطابق المالك والمسار في الأرشيف.');
    documents.push({id:meta.id,conversation_id:meta.conversation_id,storage_path:meta.storage_path,file_name:meta.file_name,mime_type:meta.mime_type,size_bytes:meta.size_bytes,visibility:meta.visibility,created_at:meta.created_at,shared_at:meta.shared_at});
    eligible=true;
   }
   if(!eligible){skipped++;continue}
   const journalEntry=journalPlan.byKey.get(item.bucket+':'+item.path)||null;
   if(journalEntry){
    const {data:active,error:touchError}=await supabaseClient.rpc('backup_restore_touch',{p_restore_id:journalPlan.restoreId});
    if(touchError||active!==true)throw new Error('انتهت صلاحية سجل استعادة المرفق قبل المعالجة: '+(touchError?.message||'تعذر تجديد سجل العملية'));
   }
   if(await backupStorageObjectExists(item.bucket,item.path)){
    await backupVerifyStorageBytes(item.bucket,item.path,digest,bytes.byteLength);
    if(journalEntry){
     const {data:retained,error:retainError}=await supabaseClient.rpc('backup_restore_retain_object',{
      p_restore_id:journalPlan.restoreId,
      p_object_id:journalEntry.object_id
     });
     if(retainError)throw new Error('تعذر تثبيت ملكية المرفق الموجود: '+retainError.message);
     if(retained===false){staged.push({bucket:item.bucket,path:item.path});restored++}
     else skipped++;
     const {data:active,error:touchError}=await supabaseClient.rpc('backup_restore_touch',{p_restore_id:journalPlan.restoreId});
     if(touchError||active!==true)throw new Error('تعذر تحديث سجل الاستعادة بعد التحقق من المرفق الموجود: '+(touchError?.message||'تعذر تجديد سجل العملية'));
    }else skipped++;
   }else{
    const options={upsert:false,contentType:item.mimeType};
    if(journalEntry)options.metadata={
     bizmind_restore_id:journalPlan.restoreId,
     bizmind_restore_object_id:journalEntry.object_id,
     bizmind_restore_sha256:journalEntry.expected_sha256
    };
    const {error:uploadError}=await supabaseClient.storage.from(item.bucket).upload(item.path,new Blob([bytes],{type:item.mimeType}),options);
    if(uploadError){
     if(await backupStorageObjectExists(item.bucket,item.path)){
      await backupVerifyStorageBytes(item.bucket,item.path,digest,bytes.byteLength);
      if(journalEntry){
       const {data:retained,error:retainError}=await supabaseClient.rpc('backup_restore_retain_object',{
        p_restore_id:journalPlan.restoreId,
        p_object_id:journalEntry.object_id
       });
       if(retainError)throw new Error('تعذر حسم ملكية الملف المتزامن: '+retainError.message);
       if(retained===false){staged.push({bucket:item.bucket,path:item.path});restored++}
       else skipped++;
       const {data:active,error:touchError}=await supabaseClient.rpc('backup_restore_touch',{p_restore_id:journalPlan.restoreId});
       if(touchError||active!==true)throw new Error('تعذر تحديث سجل الاستعادة بعد معالجة تعارض الرفع: '+(touchError?.message||'تعذر تجديد سجل العملية'));
      }else skipped++;
     }else throw new Error('تعذر رفع المرفق قبل معاملة الاستعادة: '+uploadError.message);
    }else{
     staged.push({bucket:item.bucket,path:item.path});
     await backupVerifyStorageBytes(item.bucket,item.path,digest,bytes.byteLength);
     if(journalEntry){
      const {data:active,error:touchError}=await supabaseClient.rpc('backup_restore_touch',{p_restore_id:journalPlan.restoreId});
      if(touchError||active!==true)throw new Error('تعذر تحديث سجل الاستعادة بعد رفع المرفق: '+(touchError?.message||'تعذر تجديد سجل العملية'));
     }
     restored++;
    }
   }
   if(item.bucket==='avatars')avatarUrl=supabaseClient.storage.from('avatars').getPublicUrl(item.path).data?.publicUrl||avatarUrl;
  }
  return {staged,documents,avatarUrl,restored,skipped,journalCreated:journalPrepared,restoreId:journalPlan.restoreId};
 }catch(error){
  if(journalPrepared){
   const {error:finishError}=await supabaseClient.rpc('backup_restore_finish',{
    p_restore_id:journalPlan.restoreId,p_status:'aborted',p_error:error?.message||'Attachment staging failed'
   });
   if(finishError)throw new Error(error.message+'؛ تعذر إغلاق سجل الاستعادة: '+finishError.message);
  }
  throw error;
 }
}
async function backupRestore(backup){
 const user=backupCurrentUser();
 if(!user)throw new Error('انتهت جلسة الدخول. سجّل الدخول ثم أعد المحاولة.');
 backupValidateShape(backup,user);
 const expected=await backupDigest(backupCanonicalPayload(backup));
 if(backup.checksum!==expected)throw new Error('فشل التحقق من سلامة النسخة.');
 const personal=backup.personal,available=await backupExistingConversationIds(user.id);
 await backupPreflightAttachmentIntegrity(backup,user,available);
 const restoreId=crypto.randomUUID();
 const journalPlan=await backupBuildRestoreJournalPlan(backup,user,available,restoreId);
 const staged=await backupStageRestoreAttachments(backup,user,available,journalPlan);
 const settings=personal.user_settings?.[0]?.settings;
 const settingsPatch=settings&&typeof settings==='object'&&!Array.isArray(settings)&&['dark','light','system'].includes(settings.theme)?{theme:settings.theme}:{};
 const profile={};
 const sourceProfile=backup.profile||{};
 if(typeof sourceProfile.display_name==='string'&&sourceProfile.display_name.trim())profile.display_name=sourceProfile.display_name.trim().slice(0,48);
 if(typeof sourceProfile.bio==='string')profile.bio=sourceProfile.bio.slice(0,160);
 if(staged.avatarUrl)profile.avatar_url=staged.avatarUrl;
 const payload={
  settings_patch:settingsPatch,
  profile,
  user_chat_preferences:personal.user_chat_preferences||[],
  user_conversation_settings:personal.user_conversation_settings||[],
  user_classification_rules:personal.user_classification_rules||[],
  user_conversation_classifications:personal.user_conversation_classifications||[],
  user_conversation_labels:personal.user_conversation_labels||[],
  user_conversation_label_items:personal.user_conversation_label_items||[],
  private_conversation_notes:personal.private_conversation_notes||[],
  user_message_stars:personal.user_message_stars||[],
  chat_lists:personal.chat_lists||[],
  chat_list_items:personal.chat_list_items||[],
  documents:staged.documents
 };
 if(staged.journalCreated){
  const {data:active,error:touchError}=await supabaseClient.rpc('backup_restore_touch',{p_restore_id:staged.restoreId});
  if(touchError||active!==true){
   await supabaseClient.rpc('backup_restore_finish',{
    p_restore_id:staged.restoreId,p_status:'aborted',p_error:touchError?.message||'Restore journal lease expired before atomic RPC'
   });
   throw new Error('انتهت صلاحية سجل الاستعادة قبل تنفيذ المعاملة الذرّية: '+(touchError?.message||'تعذر تجديد سجل العملية'));
  }
 }
 let rpcResult;
 try{
  rpcResult=await supabaseClient.rpc('backup_restore_atomic',{p_payload:payload});
 }catch(error){
  throw new Error('انقطع الاتصال قبل تأكيد نتيجة معاملة الاستعادة؛ احتفظنا بالملفات وسيتحقق عامل المصالحة من المراجع قبل أي تنظيف. '+(error?.message||'تعذر تأكيد نتيجة الطلب.'));
 }
 const {data,error}=rpcResult||{};
 if(error){
  const code=String(error.code||'');
  const definiteRollback=/^[0-9A-Z]{5}$/.test(code)||/^PGRST[0-9]{3}$/.test(code);
  if(!definiteRollback)throw new Error('تعذر تأكيد نتيجة معاملة قاعدة البيانات؛ احتفظنا بالملفات لأن حالة الاعتماد غير مؤكدة. '+(error.message||''));
  if(staged.journalCreated){
   const {error:finishError}=await supabaseClient.rpc('backup_restore_finish',{
    p_restore_id:staged.restoreId,p_status:'aborted',p_error:error.message||'Atomic restore rejected'
   });
   if(finishError)console.warn('Backup restore journal abort could not be confirmed:',finishError.message);
  }
  throw new Error('رفضت قاعدة البيانات إتمام الاستعادة الذرّية وتم التراجع عن معاملة البيانات؛ سيتولى عامل المصالحة تنظيف الملفات غير المرتبطة بعد التحقق: '+error.message);
 }
 if(staged.journalCreated){
  const {data:finished,error:finishError}=await supabaseClient.rpc('backup_restore_finish',{
   p_restore_id:staged.restoreId,p_status:'committed',p_error:null
  });
  if(finishError||finished!==true)console.warn('Backup restore committed but journal finalization was not confirmed; reference-aware recovery remains enabled.',finishError?.message||'');
 }
 const results=Object.entries(data||{}).map(([name,count])=>({name,restored:Number(count)||0,skipped:0}));
 results.push({name:'storage_attachments',restored:staged.restored,skipped:staged.skipped});
 return results;
}
function backupSetBusy(value){
 busy=value;
 const root=document.getElementById('backupRestoreModal');
 if(!root)return;
 root.querySelectorAll('button,input').forEach(el=>{el.disabled=value});
 if(!value){
  const apply=root.querySelector('#backupRestoreApply');
  const file=root.querySelector('#backupRestoreFile')?.files?.[0];
  const pass=root.querySelector('#backupImportPassword')?.value||'';
  const validate=root.querySelector('#backupValidateFile');
  if(apply)apply.disabled=!selectedBackup;
  if(validate)validate.disabled=!(file&&pass.length>=12);
 }
}
function backupSetStatus(message,isError){
 const node=document.getElementById('backupRestoreStatus');
 if(!node)return;
 node.textContent=message;node.dataset.state=isError?'error':'info';
}
function backupRenderPreview(backup){
 const summary=backupCountSummary(backup),node=document.getElementById('backupRestorePreview');
 if(!node)return;
 const lines=[
  'تاريخ الإنشاء: '+new Date(backup.createdAt).toLocaleString('ar-SA'),
  'معرّف الحساب: '+backup.userId,
  '',
  'البيانات الشخصية (تصدير):',
  ...summary.personal.map(item=>item.name+': '+item.count),
  '',
  'أرشيف للقراءة فقط:',
  'المحادثات: '+summary.archive.conversations,
  'الرسائل: '+summary.archive.messages,
  'الرسائل المثبتة: '+summary.archive.pins,
  'المستندات: '+summary.archive.documents,
  'الملفات المرفقة: '+summary.archive.attachments,
  'حجم الملفات: '+(summary.archive.attachmentBytes/1024/1024).toFixed(2)+' ميجابايت',
  '',
  'المحادثات والرسائل والملفات المشتركة محفوظة في الأرشيف؛ لا تُنشأ من جديد.',
  'تُستعاد القوائم الشخصية ومرفقات الحساب التي يملكها فقط.',
  'الإشعارات محفوظة داخل الملف للرجوع إليها، ولا تُدرج تلقائياً عند الاستعادة.',
  'صور القنوات أصول مشتركة؛ تُحفظ مراجعها ولا تُنسخ ضمن مرفقات الحساب.'
 ];
 node.textContent=lines.join('\n');
 document.getElementById('backupRestoreApply').disabled=!selectedBackup;
}
function backupOpenModal(){
 if(document.getElementById('backupRestoreModal')){document.getElementById('backupRestoreModal').classList.add('open');return}
 const modal=document.createElement('section');
 modal.id='backupRestoreModal';modal.className='backup-modal';modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-labelledby','backupRestoreTitle');
 modal.innerHTML=`<div class="backup-dialog"><header><div><h2 id="backupRestoreTitle">النسخ الاحتياطي والاستعادة</h2><p>إدارة نسخة بياناتك الشخصية وأرشيف المحادثات</p></div><button type="button" id="backupRestoreClose" aria-label="إغلاق">×</button></header><div class="backup-content"><section><h3>إنشاء نسخة احتياطية مشفّرة</h3><p>تُشفّر النسخة محلياً قبل تنزيلها باستخدام AES-256-GCM. اختر كلمة مرور قوية واحتفظ بها؛ لا يمكن استعادة الملف بدونها.</p><label class="backup-secret-label">كلمة مرور التشفير<input id="backupExportPassword" type="password" minlength="12" maxlength="256" autocomplete="new-password" placeholder="12 حرفاً على الأقل"></label><label class="backup-secret-label">تأكيد كلمة المرور<input id="backupExportPasswordConfirm" type="password" minlength="12" maxlength="256" autocomplete="new-password"></label><button type="button" id="backupCreateBtn" class="backup-primary">إنشاء وتنزيل نسخة مشفّرة</button></section><section><h3>استعادة نسخة مشفّرة</h3><p>اختر ملف النسخة المشفّرة وأدخل كلمة المرور نفسها لفحصه قبل الاستعادة.</p><label class="backup-file-label">اختيار ملف النسخة<input id="backupRestoreFile" type="file" accept="application/json,.json"></label><label class="backup-secret-label">كلمة مرور النسخة<input id="backupImportPassword" type="password" minlength="12" maxlength="256" autocomplete="current-password"></label><button type="button" id="backupValidateFile" class="backup-primary" disabled>فحص النسخة ومعاينتها</button><pre id="backupRestorePreview" class="backup-preview">لم يتم اختيار ملف بعد.</pre><button type="button" id="backupRestoreApply" class="backup-primary" disabled>استعادة البيانات الشخصية</button></section><aside class="backup-warning"><strong>ضوابط الحماية</strong><ul><li>التشفير يتم داخل المتصفح ولا تُرسل كلمة المرور إلى الخادم.</li><li>لا يتم تصدير كلمات المرور أو رموز الجلسات أو مفاتيح الوصول.</li><li>الرسائل والمحادثات المشتركة محفوظة في الأرشيف فقط ولا تُعاد إلى قاعدة البيانات.</li><li>لا تُحذف أي بيانات حالية؛ الاستعادة دمج وليست استبدالاً.</li><li>تُضمّن مرفقات الحساب المملوكة له فقط ضمن حدود الحجم؛ أصول القنوات المشتركة لا تُنسخ.</li><li>الإشعارات محفوظة داخل الملف كأرشيف ولا تُدرج تلقائياً عند الاستعادة.</li><li>فقدان كلمة المرور يعني تعذّر فك تشفير النسخة.</li></ul></aside><p id="backupRestoreStatus" role="status" aria-live="polite"></p></div></div>`;
 const close=()=>{modal.classList.remove('open');selectedBackup=null;modal.querySelector('#backupExportPassword').value='';modal.querySelector('#backupExportPasswordConfirm').value='';modal.querySelector('#backupImportPassword').value='';modal.querySelector('#backupRestoreFile').value='';modal.querySelector('#backupRestoreApply').disabled=true;modal.querySelector('#backupRestorePreview').textContent='لم يتم اختيار ملف بعد.'};
 modal.querySelector('#backupRestoreClose').addEventListener('click',()=>{if(!busy)close()});
 modal.addEventListener('click',event=>{if(event.target===modal&&!busy)close()});
 modal.querySelector('#backupCreateBtn').addEventListener('click',async()=>{
  if(busy)return;
  const pass=modal.querySelector('#backupExportPassword').value,confirmPass=modal.querySelector('#backupExportPasswordConfirm').value;
  if(pass.length<12)return backupSetStatus('اختر كلمة مرور لا تقل عن 12 حرفاً.',true);
  if(pass!==confirmPass)return backupSetStatus('كلمتا المرور غير متطابقتين.',true);
  backupSetBusy(true);backupSetStatus('جارٍ جمع البيانات ثم تشفير النسخة محلياً...');
  try{const backup=await backupCreate();await backupDownload(backup,pass);backupSetStatus('اكتمل إنشاء النسخة المشفّرة وتنزيلها. احتفظ بالملف وكلمة المرور في مكانين آمنين. لا يمكن بدء الاستعادة من الذاكرة؛ اختر الملف المنزّل وافحصه أولاً.')}
  catch(error){console.error('Backup export failed:',error);backupSetStatus(error.message||'تعذر إنشاء النسخة.',true)}
  finally{modal.querySelector('#backupExportPassword').value='';modal.querySelector('#backupExportPasswordConfirm').value='';backupSetBusy(false)}
 });
 const fileInput=modal.querySelector('#backupRestoreFile'),passInput=modal.querySelector('#backupImportPassword'),validateButton=modal.querySelector('#backupValidateFile');
 const updateValidateState=()=>{validateButton.disabled=!(fileInput.files?.[0]&&passInput.value.length>=12)};
 fileInput.addEventListener('change',()=>{selectedBackup=null;modal.querySelector('#backupRestoreApply').disabled=true;modal.querySelector('#backupRestorePreview').textContent='اضغط «فحص النسخة ومعاينتها» بعد إدخال كلمة المرور.';backupSetStatus('');updateValidateState()});
 passInput.addEventListener('input',updateValidateState);
 validateButton.addEventListener('click',async()=>{
  if(busy)return;selectedBackup=null;modal.querySelector('#backupRestoreApply').disabled=true;backupSetBusy(true);backupSetStatus('جارٍ فك التشفير والتحقق من سلامة الملف...');
  try{selectedBackup=await backupParseFile(fileInput.files?.[0],passInput.value);backupRenderPreview(selectedBackup);backupSetStatus('تم فك التشفير والتحقق من الملف. راجع المعاينة قبل الاستعادة.')}
  catch(error){selectedBackup=null;modal.querySelector('#backupRestorePreview').textContent='';backupSetStatus(error.message||'تعذر التحقق من الملف.',true)}
  finally{passInput.value='';backupSetBusy(false);updateValidateState()}
 });
 modal.querySelector('#backupRestoreApply').addEventListener('click',async()=>{
  if(busy||!selectedBackup)return;
  const ok=confirm('سيتم دمج الإعدادات والبيانات الشخصية من النسخة. لن تُحذف البيانات الحالية ولن تُستعاد الرسائل المشتركة. هل تريد المتابعة؟');
  if(!ok)return;
  backupSetBusy(true);backupSetStatus('جارٍ رفع المرفقات مرحلياً ثم تنفيذ الاستعادة الذرّية...');
  try{
   const results=await backupRestore(selectedBackup);
   backupSetStatus('اكتملت الاستعادة. '+results.map(row=>row.name+': '+row.restored+' مستعاد، '+row.skipped+' متجاوز').join(' | '));
   selectedBackup=null;modal.querySelector('#backupRestoreFile').value='';modal.querySelector('#backupRestoreApply').disabled=true;backupToast('اكتملت استعادة البيانات الشخصية. حدّث الصفحة لتحديث الواجهات.');
  }catch(error){console.error('Backup restore failed:',error);backupSetStatus('توقفت الاستعادة: '+(error.message||'تعذر تأكيد النتيجة؛ راجع حالة البيانات قبل إعادة المحاولة.'),true)}
  finally{backupSetBusy(false)}
 });
 document.body.append(modal);modal.classList.add('open');
}
function backupInstallEntry(){
 const profileActions=document.querySelector('#sidebar .profile');
 if(!profileActions||document.getElementById('backupRestoreOpenBtn'))return;
 const button=document.createElement('button');
 button.id='backupRestoreOpenBtn';button.type='button';button.className='iconbtn';
 button.title='النسخ الاحتياطي والاستعادة';button.setAttribute('aria-label','النسخ الاحتياطي والاستعادة');
 button.innerHTML='<i class="ph ph-shield-check"></i>';
 button.addEventListener('click',backupOpenModal);
 const logout=document.getElementById('logoutBtn');
 if(logout)profileActions.insertBefore(button,logout);else profileActions.append(button);
 const style=document.createElement('style');
 style.textContent='.backup-modal{position:fixed;inset:0;z-index:180;display:none;place-items:center;padding:14px;background:#07111dcc;direction:rtl}.backup-modal.open{display:grid}.backup-dialog{width:min(100%,680px);max-height:94dvh;overflow:auto;border:1px solid var(--line);border-radius:16px;background:var(--panel);color:var(--text);box-shadow:0 20px 70px #0005}.backup-dialog>header{position:sticky;top:0;z-index:1;display:flex;justify-content:space-between;align-items:center;padding:15px 18px;background:var(--panel);border-bottom:1px solid var(--line)}.backup-dialog h2{margin:0;font-size:17px}.backup-dialog header p,.backup-content p{margin:5px 0 0;color:var(--muted);font-size:11px;line-height:1.7}.backup-dialog header button{width:34px;height:34px;border:1px solid var(--line);border-radius:9px;background:var(--panel2);color:var(--text);font-size:22px}.backup-content{display:grid;gap:12px;padding:14px}.backup-content section,.backup-warning{padding:13px;border:1px solid var(--line);border-radius:12px;background:var(--panel2)}.backup-content h3{margin:0;font-size:13px}.backup-primary,.backup-file-label{display:inline-flex;align-items:center;justify-content:center;gap:7px;margin-top:12px;padding:10px 13px;border:0;border-radius:9px;background:var(--accent);color:#fff;font:inherit;font-size:12px;font-weight:800;cursor:pointer}.backup-primary:disabled{opacity:.45;cursor:not-allowed}.backup-file-label{background:var(--panel);border:1px solid var(--line);color:var(--text)}.backup-file-label input{max-width:190px;font-size:10px}.backup-secret-label{display:grid;gap:6px;margin-top:10px;color:var(--muted);font-size:11px}.backup-secret-label input{width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--text);font:inherit}.backup-preview{max-height:180px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;padding:10px;border-radius:9px;background:var(--panel);color:var(--muted);font:10px/1.8 ui-monospace,monospace}.backup-warning{border-color:#d49b3d66;background:#d49b3d0d;font-size:11px;line-height:1.8}.backup-warning ul{margin:7px 0 0;padding-inline-start:20px}.backup-warning strong{font-size:12px}.backup-content #backupRestoreStatus{min-height:20px;margin:0;color:var(--accent);font-size:11px;line-height:1.7;overflow-wrap:anywhere}.backup-content #backupRestoreStatus[data-state=error]{color:#d45b5b}@media(max-width:520px){.backup-modal{padding:7px}.backup-content{padding:9px}.backup-dialog{max-height:96dvh}}';
 document.head.append(style);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',backupInstallEntry,{once:true});
else backupInstallEntry();
})();
